// ============================================================================
// Travel Studio v3 — Editable Day Timetable Renderer (Phase 2)
// Clock-based times & durations, transit gap-overrun warnings,
// dashed Free/Buffer slots (>= 15 min) with pre-filled "+ Add Activity",
// inline '+' spine inserts, full inline Edit/Delete triggers,
// 1-line auto-collapsed Done/Skipped rows, Reorder Mode & Fallback Drawer.
// ============================================================================

import { bi, biSecondary, categoryIcon, categoryLabel, esc, iconHtml, ui } from './i18n.js';
import {
  analyzeTransitAndBuffer,
  buildCropImgStyle,
  buildTransitAtomicSteps,
  computeBudgetSummary,
  computeDayBudget,
  formatDurationMins,
  formatMoneyFromHome,
  formatPrevStationName,
  formatStopPriceBadge,
  formatTransitFare,
  formatTransitFareAmount,
  formatTransitSegmentsSummary,
  getContrastTextColor,
  getScheduledDepartureHint,
  getStopClockRange,
  getStopDurationChip,
  getTransitNextBusBackup,
  getTransitPlanLetter,
  getTransitScheduledDepartures,
  getTransitSegmentFrequency,
  getTransitSegmentLabel,
  isMetroMode,
  minutesToClock,
  parseTransitDurationMins, SHOW_BUDGET } from './format.js';
import { END_ANCHOR_ID, findScheduledOccurrences, getStopPlaceKey, isVehicleTransitMode, resolveDayAnchor, START_ANCHOR_ID } from './schema.js';
import { buildGoogleImagesUrl, renderDayGoogleRouteButtons, renderSplitMapButton, renderSplitSearchButton } from './maps.js';
import { formatFileSize, getMediaUrl, getStopCoverPhoto } from './media.js';
import { formatCoordsShort } from './places.js';
import { detectDayConflicts, findSafeDayForStop } from './conflicts.js';
import { weatherCodeText } from './weather.js';
import { appState } from './state.js';

function transitModeIcon(mode) {
  if (mode === 'transfer') return '<span class="transit-step-transfer-sym" aria-hidden="true">⇄</span>';
  if (mode === 'walk') return iconHtml('walk');
  if (isMetroMode(mode)) return iconHtml('metro');
  if (mode === 'train') return iconHtml('train');
  if (mode === 'taxi' || mode === 'car') return iconHtml('car');
  if (mode === 'ferry') return iconHtml('ferry');
  if (mode === 'other') return iconHtml('map');
  return iconHtml('bus');
}

function anchorTypeIcon(anchorType) {
  if (anchorType === 'hotel') return iconHtml('hotel');
  if (anchorType === 'home') return iconHtml('home');
  if (anchorType === 'airport') return iconHtml('plane');
  if (anchorType === 'station') return iconHtml('train');
  return iconHtml('anchorPin');
}

function formatCompactTransitHeaderClock(analysis, tc, lang) {
  const fmtShort = (mins) => {
    const n = Math.round(Number(mins || 0));
    if (!Number.isFinite(n) || n <= 0) return '';
    if (lang === 'zh-Hant') {
      const h = Math.floor(n / 60);
      const m = n % 60;
      if (h > 0 && m > 0) return `${h}小時${m}分`;
      if (h > 0) return `${h}小時`;
      return `${m}分`;
    }
    return formatDurationMins(n, lang);
  };
  const hasRange = analysis.transitStartMin != null && analysis.transitEndMin != null && analysis.transitEndMin > analysis.transitStartMin;
  const durMins = analysis.transitMin > 0
    ? analysis.transitMin
    : (hasRange ? analysis.transitEndMin - analysis.transitStartMin : 0);
  const durStr = fmtShort(durMins);
  if (hasRange) {
    const range = `${minutesToClock(analysis.transitStartMin)}–${minutesToClock(analysis.transitEndMin)}`;
    return durStr ? `${range} · ${durStr}` : range;
  }
  if (tc && tc.timeSlot) {
    return durStr ? `${tc.timeSlot} · ${durStr}` : tc.timeSlot;
  }
  return durStr || (tc && tc.duration ? bi(tc.duration, lang) : '');
}

function renderAnchorCard(day, anchor, tc, adjacentStop, lang) {
  if (!anchor) return '';
  const isStart = anchor.position === 'start';
  const transitMins = parseTransitDurationMins(tc);

  let clockText = '';
  if (typeof anchor.timeMin === 'number') {
    clockText = minutesToClock(anchor.timeMin);
  } else if (isStart && adjacentStop && typeof adjacentStop.startMin === 'number') {
    const leaveMin = Math.max(0, adjacentStop.startMin - transitMins);
    clockText = `${ui(lang, 'anchorEstLeave')} ${minutesToClock(leaveMin)}`;
  } else if (!isStart && adjacentStop && typeof adjacentStop.endMin === 'number') {
    const retMin = Math.min(1439, adjacentStop.endMin + transitMins);
    clockText = `${ui(lang, 'anchorEstReturn')} ${minutesToClock(retMin)}`;
  }

  return (
    `<div class="tl-row tl-anchor-row ${isStart ? 'is-start' : 'is-end'}">` +
      `<span class="tl-node is-anchor"></span>` +
      `<div class="anchor-card ${isStart ? 'is-start' : 'is-end'}">` +
        `<span class="anchor-icon-tile">${anchorTypeIcon(anchor.anchorType)}</span>` +
        '<div class="anchor-body">' +
          '<div class="anchor-top-line">' +
            `<span class="pill pill-tint anchor-role-pill">${esc(ui(lang, isStart ? 'anchorStartBadge' : 'anchorEndBadge'))}</span>` +
            (anchor.region === 'home' ? `<span class="pill pill-outline anchor-role-pill">${esc(ui(lang, 'regionHome'))}</span>` : '') +
            (clockText ? `<span class="anchor-clock tabular">${esc(clockText)}</span>` : '') +
          '</div>' +
          `<div class="anchor-title">${esc(bi(anchor.title, lang))}</div>` +
          (anchor.nativeAddress || anchor.nativeName
            ? `<div class="anchor-sub">${esc(anchor.nativeName || anchor.nativeAddress)}</div>`
            : '') +
        '</div>' +
        '<div class="anchor-actions">' +
          (anchor.nativeAddress || anchor.nativeName
            ? `<button type="button" class="stop-edit-icon-btn" data-action="copy" data-text="${esc(anchor.nativeAddress || anchor.nativeName)}" title="${esc(ui(lang, 'copy'))}" aria-label="${esc(ui(lang, 'copy'))}">${iconHtml('copy')}</button>`
            : '') +
          `<button type="button" class="stop-edit-icon-btn" data-action="open-day-anchors" data-day="${esc(day.id)}" title="${esc(ui(lang, 'dayAnchorsModalTitle'))}" aria-label="${esc(ui(lang, 'dayAnchorsModalTitle'))}">${iconHtml('edit')}</button>` +
        '</div>' +
      '</div>' +
    '</div>'
  );
}

function paymentMethodLabel(lang, method) {
  const map = {
    any: 'payAny',
    card: 'payCard',
    cash_only: 'payCashOnly',
    prepaid: 'payPrepaid',
    pass: 'payPass'
  };
  return ui(lang, map[method] || 'payAny');
}

function bookingStatusDisplay(lang, stop) {
  if (stop.bookingStatus === 'confirmed' || stop.costStatus === 'paid') {
    return { text: ui(lang, 'bookingStatusConfirmed'), cls: 'is-confirmed' };
  }
  if (stop.bookingStatus === 'to_book' || stop.costStatus === 'to_buy') {
    return { text: ui(lang, 'bookingStatusToBook'), cls: 'is-warn' };
  }
  if (stop.bookable === 'yes') {
    return { text: ui(lang, 'bookableYes'), cls: 'is-muted' };
  }
  return { text: ui(lang, 'bookingStatusNone'), cls: 'is-muted' };
}

function findTransitConnector(day, fromStop, toStop) {
  const list = day.transitConnectors || [];
  return list.find((tc) => tc.fromId === fromStop.id && tc.toId === toStop.id) || null;
}

function renderBufferSlotRow(dayId, insertIndex, buf, lang) {
  return (
    '<div class="tl-row">' +
      '<span class="tl-node is-buffer" style="top:22px"></span>' +
      '<div class="buffer-slot-card">' +
        '<div class="buffer-slot-body">' +
          `<div class="buffer-slot-time tabular">${esc(minutesToClock(buf.startMin))}–${esc(minutesToClock(buf.endMin))} · ${esc(formatDurationMins(buf.durationMin, lang))}</div>` +
          `<div class="buffer-slot-sub">${esc(ui(lang, 'freeBufferTitle'))} · ${esc(ui(lang, 'freeBufferSub'))}</div>` +
        '</div>' +
        `<button type="button" class="buffer-add-btn" data-action="open-add-activity" data-day="${esc(dayId)}" data-insert-index="${insertIndex}" data-start-min="${buf.startMin}" data-end-min="${buf.endMin}">${esc(ui(lang, 'addSlotBtn'))}</button>` +
      '</div>' +
    '</div>'
  );
}

function renderCollapsedStopRow(stop, lang) {
  const isDone = stop.status === 'done';
  const clock = getStopClockRange(stop);
  const cat = stop.category || 'activity';

  return (
    `<div class="tl-row" data-stop-row="${esc(stop.id)}">` +
      `<span class="tl-node ${isDone ? 'is-done' : 'is-skipped'}"></span>` +
      `<div class="collapsed-stop-row ${isDone ? 'is-done' : 'is-skipped'}" data-action="toggle-collapsed-stop" data-stop-id="${esc(stop.id)}" role="button" tabindex="0">` +
        (clock ? `<span class="collapsed-stop-time tabular">${esc(clock)}</span>` : '') +
        `<span class="collapsed-stop-cat" style="color:var(--cat-${esc(cat)})" aria-hidden="true">${categoryIcon(cat)}</span>` +
        `<span class="collapsed-stop-title">${esc(bi(stop.title, lang))}</span>` +
        `<span class="pill ${isDone ? 'pill-success' : 'pill-outline'}" style="padding:2px 7px;font-size:11px;flex-shrink:0">${isDone ? `${iconHtml('check')} ` : ''}${esc(ui(lang, stop.status))}</span>` +
        `<span style="color:var(--text-muted);display:inline-flex;flex-shrink:0">${iconHtml('chevronDown')}</span>` +
      '</div>' +
    '</div>'
  );
}

function renderCollapsedOptionalRow(day, stop, hasConflict, lang) {
  const clock = getStopClockRange(stop);
  const cat = stop.category || 'activity';
  const classes = ['collapsed-optional-row'];
  if (hasConflict) classes.push('is-conflict');
  if (appState.highlightStopId === stop.id) classes.push('is-map-focus');

  return (
    `<div class="tl-row" data-stop-row="${esc(stop.id)}">` +
      `<span class="tl-node is-optional-node cat-${esc(cat)}"></span>` +
      `<div class="${classes.join(' ')}" data-action="toggle-optional-stop" data-stop-id="${esc(stop.id)}" role="button" tabindex="0" aria-expanded="false">` +
        (clock ? `<span class="collapsed-opt-time tabular">${esc(clock)}</span>` : '') +
        `<span class="collapsed-stop-cat" style="color:var(--cat-${esc(cat)})" aria-hidden="true">${categoryIcon(cat)}</span>` +
        `<span class="collapsed-opt-title">${esc(bi(stop.title, lang))}</span>` +
        `<button type="button" class="optional-confirm-btn" data-action="confirm-optional-stop" data-day="${esc(day.id)}" data-stop-id="${esc(stop.id)}" title="${esc(ui(lang, 'confirmActivityFullBtn'))}">${iconHtml('check')} ${esc(ui(lang, 'confirmActivityBtn'))}</button>` +
        `<span class="collapsed-opt-chevron" aria-hidden="true">${iconHtml('chevronDown')}</span>` +
      '</div>' +
    '</div>'
  );
}

function renderStopCard(trip, day, stop, { index, hasConflict, lang }) {
  const isReorder = appState.reorderMode;
  const isDoneOrSkipped = stop.status === 'done' || stop.status === 'skipped';
  const isOptional = stop.kind === 'optional';

  // Auto-collapsed 1-line row for Done and Skipped stops (tappable to expand)
  if (!isReorder && isDoneOrSkipped && !appState.expandedCollapsedStops[stop.id]) {
    return renderCollapsedStopRow(stop, lang);
  }

  // Auto-collapsed slim dotted bar for Optional (kind === "optional") stops (tappable to expand)
  if (!isReorder && !isDoneOrSkipped && isOptional && !appState.expandedOptionalStops[stop.id]) {
    return renderCollapsedOptionalRow(day, stop, hasConflict, lang);
  }

  const cat = stop.category || 'activity';
  const isExpanded = Boolean(appState.expandedStops[stop.id]);
  const clock = getStopClockRange(stop);
  const durChip = getStopDurationChip(stop, lang);
  const isPinned = stop.locationStatus === 'pinned' && typeof stop.lat === 'number' && typeof stop.lng === 'number';

  const cardClasses = ['stop-card'];
  if (stop.kind === 'optional') cardClasses.push('is-optional');
  if (hasConflict) cardClasses.push('is-conflict');
  if (appState.highlightStopId === stop.id) cardClasses.push('is-map-focus');

  // Compact Reorder Row when Done/Skipped inside Reorder Mode
  if (isReorder && isDoneOrSkipped) {
    return (
      '<div class="tl-row">' +
        `<span class="tl-node ${stop.status === 'done' ? 'is-done' : 'is-skipped'}"></span>` +
        `<article class="${cardClasses.join(' ')}" data-stop-id="${esc(stop.id)}" data-stop-index="${index}">` +
          '<div class="compact-reorder-row">' +
            '<div class="reorder-left">' +
              `<button type="button" class="drag-handle" data-drag-handle="1" aria-label="Drag">${iconHtml('grip')}</button>` +
              `<button type="button" class="btn-icon-sq" data-action="move-up" data-day="${esc(day.id)}" data-index="${index}" aria-label="Move Up">${iconHtml('up')}</button>` +
              `<button type="button" class="btn-icon-sq" data-action="move-down" data-day="${esc(day.id)}" data-index="${index}" aria-label="Move Down">${iconHtml('down')}</button>` +
            '</div>' +
            `<div style="flex:1;min-width:0"><div class="stop-title" style="margin:0;font-size:14px">${esc(bi(stop.title, lang))}</div></div>` +
            `<span class="pill ${stop.status === 'done' ? 'pill-success' : ''}">${esc(ui(lang, stop.status))}</span>` +
          '</div>' +
        '</article>' +
      '</div>'
    );
  }

  const costBadgeClass =
    stop.costStatus === 'paid' || stop.costStatus === 'pass_covered'
      ? 'pill-success'
      : stop.costStatus === 'to_buy'
        ? 'pill-warning'
        : '';

  let html =
    '<div class="tl-row">' +
      `<span class="tl-node cat-${esc(cat)}${stop.status === 'done' ? ' is-done' : (stop.status === 'skipped' ? ' is-skipped' : '')}"></span>` +
      `<article class="${cardClasses.join(' ')}" data-stop-id="${esc(stop.id)}" data-stop-index="${index}">`;

  if (isReorder) {
    html +=
      '<div class="reorder-bar">' +
        '<div class="reorder-left">' +
          `<button type="button" class="drag-handle" data-drag-handle="1" aria-label="Drag to reorder">${iconHtml('grip')}</button>` +
          `<button type="button" class="btn-icon-sq" data-action="move-up" data-day="${esc(day.id)}" data-index="${index}" aria-label="Move Up">${iconHtml('up')}</button>` +
          `<button type="button" class="btn-icon-sq" data-action="move-down" data-day="${esc(day.id)}" data-index="${index}" aria-label="Move Down">${iconHtml('down')}</button>` +
        '</div>' +
        `<select class="move-day-select" data-action="move-day-select" data-from="${esc(day.id)}" data-stop-id="${esc(stop.id)}">` +
          `<option value="">${esc(ui(lang, 'moveToDay'))}</option>` +
          (trip.days || [])
            .map(
              (d) =>
                `<option value="${esc(d.id)}"${d.id === day.id ? ' disabled' : ''}>${esc(ui(lang, 'dayPrefix') + d.dayNumber + ui(lang, 'daySuffix') + ' · ' + bi(d.dateLabel, lang))}</option>`
            )
            .join('') +
          `<option value="unassigned">${esc(ui(lang, 'moveToDirectory'))}</option>` +
        '</select>' +
      '</div>';
  }

  const isPhotoMode = appState.prefs.viewMode === 'photo';
  const photoSize = appState.prefs.photoSize || 'medium';
  const photoFit = (appState.prefs.photoFit && appState.prefs.photoFit[photoSize]) || (photoSize === 'large' ? 'fit' : 'crop');
  const coverPhoto = getStopCoverPhoto(stop);
  const coverUrl = coverPhoto ? getMediaUrl(coverPhoto.attachmentId) : '';
  const coverStyle = coverPhoto ? buildCropImgStyle(coverPhoto.crop, photoFit === 'crop') : '';
  const qrCount = Array.isArray(stop.qrCodes) ? stop.qrCodes.length : 0;
  const pdfCount = Array.isArray(stop.attachments) ? stop.attachments.length : 0;
  const photoCount = Array.isArray(stop.photos) ? stop.photos.length : 0;

  // Top Badges + Clock + Duration + Category Accent + Price & Edit Buttons
  const repeatCount = stop.placeId ? findScheduledOccurrences(trip, getStopPlaceKey(stop)).length : 1;
  const topBadgesHtml =
    '<div class="stop-top-row">' +
      '<div class="stop-badges-left">' +
        (clock ? `<span class="pill pill-primary tabular">${esc(clock)}</span>` : '') +
        (durChip ? `<span class="pill tabular">${esc(durChip)}</span>` : '') +
        `<span class="pill cat-badge-${esc(cat)}">${categoryIcon(cat)} ${esc(categoryLabel(lang, cat))}</span>` +
        (repeatCount > 1 ? `<span class="pill pill-tint tabular">${esc(ui(lang, 'repeatBadgeCount', { n: repeatCount }))}</span>` : '') +
        (stop.kind === 'optional' ? `<span class="pill pill-outline">${esc(ui(lang, 'optionalTag'))}</span>` : '') +
        (stop.bookingFlag ? `<span class="pill ${costBadgeClass}">${esc(bi(stop.bookingFlag, lang))}</span>` : '') +
        (stop.paymentMethod === 'cash_only' ? `<span class="pill pill-warning">${esc(ui(lang, 'payCashOnly'))}</span>` : '') +
      '</div>' +
      '<div class="stop-top-actions">' +
        (SHOW_BUDGET ? `<button type="button" class="price-chip tabular" data-action="open-price" data-container="${esc(day.id)}" data-stop-id="${esc(stop.id)}" title="${esc(ui(lang, 'priceModalTitle'))}">${esc(formatStopPriceBadge(trip, stop))}</button>` : '') +
        `<button type="button" class="stop-edit-icon-btn" data-action="open-activity-editor" data-container="${esc(day.id)}" data-stop-id="${esc(stop.id)}" title="${esc(ui(lang, 'activityEditTitle'))}" aria-label="${esc(ui(lang, 'activityEditTitle'))}">${iconHtml('edit')}</button>` +
        (isDoneOrSkipped && !isReorder
          ? `<button type="button" class="stop-edit-icon-btn" data-action="toggle-collapsed-stop" data-stop-id="${esc(stop.id)}" aria-label="Collapse">${iconHtml('chevronUp')}</button>`
          : isOptional && !isReorder
            ? `<button type="button" class="stop-edit-icon-btn" data-action="toggle-optional-stop" data-stop-id="${esc(stop.id)}" aria-label="Collapse">${iconHtml('chevronUp')}</button>`
            : '') +
      '</div>' +
    '</div>';

  const subParts = [];
  if (stop.subtitle && bi(stop.subtitle, lang)) subParts.push(bi(stop.subtitle, lang));
  const secTitle = biSecondary(stop.title, lang);
  if (secTitle) subParts.push(secTitle);
  const titleBlockHtml =
    `<h3 class="stop-title">${esc(bi(stop.title, lang))}</h3>` +
    (subParts.length ? `<div class="stop-subtitle">${esc(subParts.join(' · '))}</div>` : '');

  if (isPhotoMode) {
    if (photoSize === 'large') {
      const bannerHtml = coverUrl
        ? `<button type="button" class="photo-mode-banner is-fit-${esc(photoFit)}" data-action="open-stop-photo-viewer" data-container="${esc(day.id)}" data-stop-id="${esc(stop.id)}" data-attachment-id="${esc(coverPhoto.attachmentId)}" aria-label="${esc(bi(stop.title, lang))}">` +
            `<img src="${esc(coverUrl)}" alt="${esc(bi(stop.title, lang))}" loading="lazy"${coverStyle ? ` style="${esc(coverStyle)}"` : ''}>` +
            (photoCount > 1 ? `<span class="photo-thumb-count tabular">${photoCount}</span>` : '') +
          '</button>'
        : `<button type="button" class="photo-mode-banner is-empty" data-action="trigger-stop-photo-upload" data-container="${esc(day.id)}" data-stop-id="${esc(stop.id)}" title="${esc(ui(lang, 'uploadPhotoBtn'))}">` +
            iconHtml('camera') +
            `<span>${esc(ui(lang, 'addCoverPhotoHint'))}</span>` +
          '</button>';
      html += bannerHtml + topBadgesHtml + titleBlockHtml;
    } else {
      const thumbHtml = coverUrl
        ? `<button type="button" class="photo-mode-thumb is-size-${esc(photoSize)} is-fit-${esc(photoFit)}" data-action="open-stop-photo-viewer" data-container="${esc(day.id)}" data-stop-id="${esc(stop.id)}" data-attachment-id="${esc(coverPhoto.attachmentId)}" aria-label="${esc(bi(stop.title, lang))}">` +
            `<img src="${esc(coverUrl)}" alt="${esc(bi(stop.title, lang))}" loading="lazy"${coverStyle ? ` style="${esc(coverStyle)}"` : ''}>` +
            (photoCount > 1 ? `<span class="photo-thumb-count tabular">${photoCount}</span>` : '') +
          '</button>'
        : `<button type="button" class="photo-mode-thumb is-size-${esc(photoSize)} is-empty" data-action="trigger-stop-photo-upload" data-container="${esc(day.id)}" data-stop-id="${esc(stop.id)}" title="${esc(ui(lang, 'uploadPhotoBtn'))}">` +
            iconHtml('camera') +
            `<span>${esc(ui(lang, 'addCoverPhotoHint'))}</span>` +
          '</button>';

      html +=
        topBadgesHtml +
        `<div class="photo-mode-head is-size-${esc(photoSize)}">` +
          thumbHtml +
          '<div class="photo-mode-main">' +
            titleBlockHtml +
          '</div>' +
        '</div>';
    }
  } else {
    html += topBadgesHtml + titleBlockHtml;
  }

  // Advisory Callout
  if (stop.advisory) {
    html += `<div class="stop-advisory">${iconHtml('alert')} <span>${esc(bi(stop.advisory, lang))}</span></div>`;
  }

  // Native Local Name / Address Box + Copy (kept compact in Photo Mode unless expanded)
  if ((!isPhotoMode || isExpanded) && (stop.nativeName || stop.nativeAddress)) {
    html +=
      '<div class="native-box">' +
        '<div style="min-width:0">' +
          `<div class="native-box-text">${esc(stop.nativeName || stop.nativeAddress)}</div>` +
          (stop.nativeName && stop.nativeAddress ? `<div class="card-sub" style="font-size:12px">${esc(stop.nativeAddress)}</div>` : '') +
        '</div>' +
        `<button type="button" class="btn btn-sm" data-action="copy" data-text="${esc(stop.nativeAddress || stop.nativeName)}">${iconHtml('copy')} ${esc(ui(lang, 'copy'))}</button>` +
      '</div>';
  }

  // Compact Quick Action Row: Google Maps | v + Google Search/Links | v + Details + QR shortcut + Status
  html +=
    '<div class="stop-footer-actions">' +
      '<div class="stop-footer-left">' +
        renderSplitMapButton({ trip, lang, stop, compact: true, align: 'left' }) +
        renderSplitSearchButton({ trip, lang, stop, containerId: day.id, compact: true, align: 'left' }) +
        `<button type="button" class="btn btn-sm stop-details-btn" data-action="toggle-expand" data-stop-id="${esc(stop.id)}">` +
          (isExpanded
            ? `${iconHtml('chevronUp')} ${esc(ui(lang, 'hideDetails'))}`
            : `${esc(ui(lang, 'details'))}${pdfCount + qrCount > 0 ? ` (${pdfCount + qrCount})` : ''}`) +
        '</button>' +
        (qrCount > 0 && !isExpanded
          ? `<button type="button" class="btn btn-primary btn-sm stop-qr-quick-btn" data-action="open-qr-viewer" data-container="${esc(day.id)}" data-stop-id="${esc(stop.id)}" title="${esc(ui(lang, 'showQrBtn'))}">${iconHtml('qr')} QR</button>`
          : '') +
        (isOptional
          ? `<button type="button" class="btn btn-sm optional-confirm-card-btn" data-action="confirm-optional-stop" data-day="${esc(day.id)}" data-stop-id="${esc(stop.id)}">${iconHtml('check')} ${esc(ui(lang, 'confirmActivityFullBtn'))}</button>`
          : '') +
      '</div>' +
      '<div class="status-seg" role="group" aria-label="Status">' +
        `<button type="button" class="status-seg-btn ${stop.status === 'pending' ? 'active' : ''}" data-action="set-status" data-day="${esc(day.id)}" data-stop-id="${esc(stop.id)}" data-status="pending">${esc(ui(lang, 'pending'))}</button>` +
        `<button type="button" class="status-seg-btn ${stop.status === 'done' ? 'active-done' : ''}" data-action="set-status" data-day="${esc(day.id)}" data-stop-id="${esc(stop.id)}" data-status="done">${esc(ui(lang, 'done'))}</button>` +
        `<button type="button" class="status-seg-btn ${stop.status === 'skipped' ? 'active-skipped' : ''}" data-action="set-status" data-day="${esc(day.id)}" data-stop-id="${esc(stop.id)}" data-status="skipped">${esc(ui(lang, 'skipped'))}</button>` +
      '</div>' +
    '</div>';

  // Expanded Details Drawer (Aligned with Approved Stitch Screen 06)
  if (isExpanded) {
    const bStatus = bookingStatusDisplay(lang, stop);
    const feeLabel = stop.feeType === 'free' ? ui(lang, 'feeFree') : ui(lang, 'feePaid');
    const bookableText = stop.bookable === 'yes' ? ui(lang, 'bookableYes') : ui(lang, 'bookableNo');
    const whenText = bi(stop.bookingWhen || stop.hktWindow, lang);
    const payText = paymentMethodLabel(lang, stop.paymentMethod);
    const hoursText = bi(stop.hours, lang);
    const costNoteText = bi(stop.costNote, lang);
    const notesText = bi(stop.notes, lang);
    const googleImgUrl = buildGoogleImagesUrl(stop, trip, lang);

    html += `<div class="stop-details" data-media-drop-container="${esc(day.id)}" data-media-drop-stop="${esc(stop.id)}">`;

    // 1. Location Pin Status Row + Actions
    html +=
      '<div class="loc-status-bar">' +
        (isPinned
          ? `<span class="pill pill-success tabular">${iconHtml('pin')} ${esc(ui(lang, 'locationPinned'))} · ${esc(formatCoordsShort(stop.lat, stop.lng))}</span>`
          : `<span class="pill pill-warning">${iconHtml('pin')} ${esc(ui(lang, 'locationUnpinned'))}</span>`) +
        '<div class="loc-status-actions">' +
          (!isPinned
            ? `<button type="button" class="btn btn-sm" data-action="auto-find-stop" data-container="${esc(day.id)}" data-stop-id="${esc(stop.id)}">${iconHtml('crosshair')} ${esc(ui(lang, 'autoFindLocationBtn'))}</button>`
            : '') +
          `<button type="button" class="btn btn-sm" data-action="unassign-stop" data-day="${esc(day.id)}" data-stop-id="${esc(stop.id)}" title="${esc(ui(lang, 'moveBackUnassignedBtn'))}">${iconHtml('inbox')} ${esc(ui(lang, 'moveBackUnassignedShort'))}</button>` +
          `<button type="button" class="btn btn-sm" data-action="open-activity-editor" data-container="${esc(day.id)}" data-stop-id="${esc(stop.id)}">${iconHtml('edit')} ${esc(ui(lang, 'editBtn'))}</button>` +
        '</div>' +
      '</div>';

    // 2. Structured Booking & Fee Panel (Stitch Screen 06)
    html +=
      '<div class="detail-booking-box">' +
        '<div class="detail-section-head">' +
          `<span class="detail-section-title">${iconHtml('ticket')} ${esc(ui(lang, 'bookingFeeSectionTitle'))}</span>` +
          `<button type="button" class="detail-inline-edit" data-action="open-activity-editor" data-container="${esc(day.id)}" data-stop-id="${esc(stop.id)}">${iconHtml('edit')} ${esc(ui(lang, 'editBtn'))}</button>` +
        '</div>' +
        '<div class="detail-booking-grid">' +
          '<div class="detail-booking-cell">' +
            `<div class="detail-cell-label">${esc(ui(lang, 'bookingStatusLabel'))}</div>` +
            `<div class="detail-cell-val ${bStatus.cls}">${esc(bStatus.text)} · ${esc(bookableText)}</div>` +
          '</div>' +
          '<div class="detail-booking-cell">' +
            `<div class="detail-cell-label">${esc(ui(lang, 'feeTypeLabel'))} · ${esc(ui(lang, 'paymentMethodLabel'))}</div>` +
            `<div class="detail-cell-val tabular">${esc(feeLabel)} · ${esc(formatStopPriceBadge(trip, stop))} <span class="detail-pay-pill${stop.paymentMethod === 'cash_only' ? ' is-cash-only' : ''}">${esc(payText)}</span></div>` +
          '</div>' +
          (stop.bookingRef
            ? '<div class="detail-booking-cell">' +
                `<div class="detail-cell-label">${esc(ui(lang, 'bookingRefLabel'))}</div>` +
                '<div class="detail-cell-ref">' +
                  `<strong class="tabular">${esc(stop.bookingRef)}</strong>` +
                  `<button type="button" class="detail-copy-mini" data-action="copy" data-text="${esc(stop.bookingRef)}" aria-label="Copy Ref">${iconHtml('copy')}</button>` +
                '</div>' +
              '</div>'
            : '') +
          (whenText
            ? '<div class="detail-booking-cell">' +
                `<div class="detail-cell-label">${esc(ui(lang, 'bookingWhenLabel'))}</div>` +
                `<div class="detail-cell-val">${esc(whenText)}${stop.passLabel ? ` · ${esc(bi(stop.passLabel, lang))}` : ''}</div>` +
              '</div>'
            : '') +
          (hoursText
            ? '<div class="detail-booking-cell is-full">' +
                `<div class="detail-cell-label">${esc(ui(lang, 'hoursFieldLabel'))}</div>` +
                `<div class="detail-cell-val">${esc(hoursText)}</div>` +
              '</div>'
            : '') +
          (costNoteText
            ? '<div class="detail-booking-cell is-full">' +
                `<div class="detail-cell-label">${esc(ui(lang, 'costPlanLabel'))}</div>` +
                `<div class="detail-cell-val">${esc(costNoteText)}</div>` +
              '</div>'
            : '') +
        '</div>' +
      '</div>';

    // 3. Extra Notes & Tips
    if (notesText || stop.userNotes || (stop.backupOption && bi(stop.backupOption, lang))) {
      html +=
        '<div class="detail-notes-block">' +
          `<div class="detail-section-title" style="margin-bottom:4px">${iconHtml('book')} ${esc(ui(lang, 'extraNotesTitle'))}</div>` +
          (notesText ? `<p class="detail-note-text">${esc(notesText)}</p>` : '') +
          (stop.userNotes ? `<div class="personal-note-callout"><strong>${esc(ui(lang, 'extraNotesLabel'))}:</strong> ${esc(stop.userNotes)}</div>` : '') +
          (stop.backupOption && bi(stop.backupOption, lang) ? `<div class="backup-callout"><strong>${esc(ui(lang, 'backupLabel'))}</strong> ${esc(bi(stop.backupOption, lang))}</div>` : '') +
        '</div>';
    }

    // 4. Activity Photos Section (Upload + Paste + Find on Google Images + Set as Cover + Optional Manual Crop)
    const photos = Array.isArray(stop.photos) ? stop.photos : [];
    const manualCropOn = Boolean(appState.prefs.enableManualCrop);
    html +=
      '<div class="detail-media-section">' +
        '<div class="detail-section-head">' +
          `<span class="detail-section-title">${iconHtml('image')} ${esc(ui(lang, 'photoSectionTitle'))} (${photos.length})</span>` +
          `<a class="detail-inline-link" href="${esc(googleImgUrl)}" target="_blank" rel="noopener noreferrer">${iconHtml('search')} ${esc(ui(lang, 'findPhotoGoogleBtn'))}</a>` +
        '</div>' +
        (photos.length
          ? '<div class="media-photo-strip">' +
              photos
                .map((ph) => {
                  const url = getMediaUrl(ph.attachmentId);
                  const isCov = Boolean(ph.isCover);
                  const phCropStyle = buildCropImgStyle(ph.crop, true);
                  return (
                    `<div class="media-photo-item${isCov ? ' is-cover' : ''}">` +
                      `<button type="button" class="media-photo-open" data-action="open-stop-photo-viewer" data-container="${esc(day.id)}" data-stop-id="${esc(stop.id)}" data-attachment-id="${esc(ph.attachmentId)}">` +
                        (url ? `<img src="${esc(url)}" alt="${esc(ph.caption || bi(stop.title, lang))}" loading="lazy"${phCropStyle ? ` style="${esc(phCropStyle)}"` : ''}>` : `<span class="media-missing">${iconHtml('image')}</span>`) +
                      '</button>' +
                      (isCov
                        ? `<span class="media-cover-badge">${iconHtml('starFilled')} ${esc(ui(lang, 'coverBadge'))}</span>`
                        : `<button type="button" class="media-set-cover-btn" data-action="set-stop-cover" data-container="${esc(day.id)}" data-stop-id="${esc(stop.id)}" data-photo-id="${esc(ph.id)}" title="${esc(ui(lang, 'setAsCoverBtn'))}">${iconHtml('star')} ${esc(ui(lang, 'setAsCoverBtn'))}</button>`) +
                      (manualCropOn && url
                        ? `<button type="button" class="media-crop-btn" data-action="open-photo-crop" data-target-kind="stop" data-container="${esc(day.id)}" data-stop-id="${esc(stop.id)}" data-photo-id="${esc(ph.id)}" title="${esc(ui(lang, 'adjustCropBtn'))}" aria-label="${esc(ui(lang, 'adjustCropBtn'))}">${iconHtml('crop')}</button>`
                        : '') +
                      `<button type="button" class="media-remove-x" data-action="remove-stop-photo" data-container="${esc(day.id)}" data-stop-id="${esc(stop.id)}" data-photo-id="${esc(ph.id)}" aria-label="Remove">&times;</button>` +
                    '</div>'
                  );
                })
                .join('') +
            '</div>'
          : '') +
        '<div class="media-action-row">' +
          `<button type="button" class="btn btn-sm" data-action="trigger-stop-photo-upload" data-container="${esc(day.id)}" data-stop-id="${esc(stop.id)}">${iconHtml('upload')} ${esc(ui(lang, 'uploadPhotoBtn'))}</button>` +
          `<button type="button" class="btn btn-sm" data-action="paste-stop-photo" data-container="${esc(day.id)}" data-stop-id="${esc(stop.id)}">${iconHtml('clipboard')} ${esc(ui(lang, 'pastePhotoBtn'))}</button>` +
        '</div>' +
      '</div>';

    // 5. Multi-PDF Attachments Section (Android-Safe Chips: Open / Download / Rename / Remove)
    const pdfs = Array.isArray(stop.attachments) ? stop.attachments : [];
    html +=
      '<div class="detail-media-section">' +
        '<div class="detail-section-head">' +
          `<span class="detail-section-title">${iconHtml('filePdf')} ${esc(ui(lang, 'pdfSectionTitle'))} (${pdfs.length})</span>` +
        '</div>' +
        '<div class="pdf-chip-list">' +
          pdfs
            .map((pdf) => {
              const sizeStr = formatFileSize(pdf.size);
              return (
                '<div class="pdf-chip">' +
                  `<button type="button" class="pdf-chip-main" data-action="open-pdf" data-attachment-id="${esc(pdf.attachmentId || pdf.id)}" data-name="${esc(pdf.name)}">` +
                    `<span class="pdf-chip-icon">PDF</span>` +
                    `<span class="pdf-chip-name">${esc(pdf.name)}</span>` +
                    (sizeStr ? `<span class="pdf-chip-size tabular">${esc(sizeStr)}</span>` : '') +
                  '</button>' +
                  '<div class="pdf-chip-tools">' +
                    `<button type="button" class="pdf-chip-tool" data-action="rename-pdf" data-container="${esc(day.id)}" data-stop-id="${esc(stop.id)}" data-pdf-id="${esc(pdf.id)}" title="${esc(ui(lang, 'renamePdfBtn'))}" aria-label="${esc(ui(lang, 'renamePdfBtn'))}">${iconHtml('edit')}</button>` +
                    `<button type="button" class="pdf-chip-tool" data-action="download-pdf" data-attachment-id="${esc(pdf.attachmentId || pdf.id)}" data-name="${esc(pdf.name)}" title="${esc(ui(lang, 'downloadPdfBtn'))}" aria-label="${esc(ui(lang, 'downloadPdfBtn'))}">${iconHtml('download')}</button>` +
                    `<button type="button" class="pdf-chip-tool is-danger" data-action="remove-pdf" data-container="${esc(day.id)}" data-stop-id="${esc(stop.id)}" data-pdf-id="${esc(pdf.id)}" aria-label="Remove">&times;</button>` +
                  '</div>' +
                '</div>'
              );
            })
            .join('') +
          `<button type="button" class="pdf-upload-dashed-btn" data-action="trigger-stop-pdf-upload" data-container="${esc(day.id)}" data-stop-id="${esc(stop.id)}">${esc(ui(lang, 'uploadPdfBtn'))}</button>` +
        '</div>' +
      '</div>';

    // 6. QR Codes Section (Prominent Full-Width CTA when attached — Zero "Show to Driver")
    const qrs = Array.isArray(stop.qrCodes) ? stop.qrCodes : [];
    html += '<div class="detail-media-section">';
    if (qrs.length > 0) {
      html +=
        `<button type="button" class="qr-primary-cta" data-action="open-qr-viewer" data-container="${esc(day.id)}" data-stop-id="${esc(stop.id)}">` +
          `${iconHtml('qr')} <span>${esc(ui(lang, 'showQrBtn'))} (${qrs.length})</span>` +
        '</button>' +
        '<div class="qr-manage-row">' +
          qrs
            .map(
              (q, qi) =>
                '<span class="qr-mini-chip">' +
                  `<button type="button" data-action="open-qr-viewer" data-container="${esc(day.id)}" data-stop-id="${esc(stop.id)}" data-qr-index="${qi}">${esc(q.label || `QR #${qi + 1}`)}</button>` +
                  `<button type="button" class="qr-mini-remove" data-action="remove-stop-qr" data-container="${esc(day.id)}" data-stop-id="${esc(stop.id)}" data-qr-id="${esc(q.id)}" aria-label="Remove">&times;</button>` +
                '</span>'
            )
            .join('') +
          `<button type="button" class="btn btn-sm" data-action="trigger-stop-qr-upload" data-container="${esc(day.id)}" data-stop-id="${esc(stop.id)}">${iconHtml('upload')} ${esc(ui(lang, 'uploadQrBtn'))}</button>` +
          `<button type="button" class="btn btn-sm" data-action="paste-stop-qr" data-container="${esc(day.id)}" data-stop-id="${esc(stop.id)}">${iconHtml('clipboard')} ${esc(ui(lang, 'pasteQrBtn'))}</button>` +
        '</div>';
    } else {
      html +=
        '<div class="media-action-row">' +
          `<button type="button" class="btn btn-sm" data-action="trigger-stop-qr-upload" data-container="${esc(day.id)}" data-stop-id="${esc(stop.id)}">${iconHtml('qr')} ${esc(ui(lang, 'uploadQrBtn'))}</button>` +
          `<button type="button" class="btn btn-sm" data-action="paste-stop-qr" data-container="${esc(day.id)}" data-stop-id="${esc(stop.id)}">${iconHtml('clipboard')} ${esc(ui(lang, 'pasteQrBtn'))}</button>` +
        '</div>';
    }
    html += '</div>';

    html += '</div>';
  }

  html += '</article></div>';
  return html;
}

function renderTransitRow(trip, day, fromStop, toStop, insertIndex, tc, analysis, lang) {
  const suggestedStart =
    analysis.preBuffer
      ? analysis.preBuffer.startMin
      : typeof fromStop.endMin === 'number'
        ? fromStop.endMin
        : 600;
  const suggestedEnd =
    analysis.preBuffer
      ? analysis.preBuffer.endMin
      : typeof toStop.startMin === 'number' && toStop.startMin > suggestedStart
        ? toStop.startMin
        : suggestedStart + 60;

  let html = '';

  // Render pre-transit leftover Free / Buffer slot (>= 15 min)
  if (analysis.preBuffer) {
    html += renderBufferSlotRow(day.id, insertIndex, analysis.preBuffer, lang);
  }

  const transitKey = `${day.id}::${fromStop.id}::${toStop.id}`;
  const isTransitFocused = appState.highlightTransitKey === transitKey;

  // Empty (unset) transit connector: compact dashed prompt + Google launcher
  if (!tc) {
    html +=
      `<div class="tl-row tl-transit-row${isTransitFocused ? ' is-map-focus' : ''}" data-transit-key="${esc(transitKey)}">` +
        `<button type="button" class="spine-insert-btn" data-action="open-quick-insert" data-day="${esc(day.id)}" data-insert-index="${insertIndex}" data-start-min="${suggestedStart}" data-end-min="${suggestedEnd}" data-from-id="${esc(fromStop.id)}" data-to-id="${esc(toStop.id)}" title="${esc(ui(lang, 'quickInsertTitle'))}" aria-label="Insert stop or transit here">+</button>` +
        '<div class="transit-inner">' +
          (analysis.clockLabel ? `<div class="transit-clock-meta tabular"><span>${esc(analysis.clockLabel)}</span></div>` : '') +
          '<div class="transit-pill-row">' +
            `<button type="button" class="transit-pill is-empty" data-action="open-transit-editor" data-day="${esc(day.id)}" data-from-id="${esc(fromStop.id)}" data-to-id="${esc(toStop.id)}" title="${esc(ui(lang, 'transitEditTitle'))}">` +
              iconHtml('map') +
              `<span class="transit-pill-text">${esc(ui(lang, 'customTransit'))}</span>` +
              `<span class="transit-edit-hint">${iconHtml('edit')}</span>` +
            '</button>' +
            renderSplitMapButton({
              trip,
              lang,
              fromStop,
              toStop,
              mode: 'bus',
              compact: true,
              miniLabel: true,
              align: 'right'
            }) +
          '</div>' +
        '</div>' +
      '</div>';

    if (analysis.postBuffer) {
      html += renderBufferSlotRow(day.id, insertIndex, analysis.postBuffer, lang);
    }
    return html;
  }

  // Populated transit connector: clean Header + Numbered 1. 2. 3. 4. Steps + Default-Collapsed Details
  const headerClockText = formatCompactTransitHeaderClock(analysis, tc, lang);
  const fareChipText = formatTransitFareAmount(trip, tc, lang);
  const fullFareStr = formatTransitFare(trip, tc, lang);
  const fareNoteStr = tc.fareNote ? bi(tc.fareNote, lang) : '';
  const routeImages = Array.isArray(tc.routeImages) ? tc.routeImages : [];
  const transitPdfs = Array.isArray(tc.attachments) ? tc.attachments : [];
  const firstRouteUrl = routeImages.length ? getMediaUrl(routeImages[0].attachmentId) : '';
  const extraNotesStr = tc.extraNotes ? bi(tc.extraNotes, lang) : '';
  const freqStr = tc.frequency ? bi(tc.frequency, lang) : '';
  const firstLastStr = tc.firstLastService || '';
  const schedDepStr = getTransitScheduledDepartures(tc, lang);
  const schedDepHint = getScheduledDepartureHint(tc, lang);
  const nextBusStr = getTransitNextBusBackup(tc, lang);

  const segServiceParts = (Array.isArray(tc.segments) ? tc.segments : [])
    .filter((s) => s && (getTransitSegmentFrequency(s, lang) || s.firstLastService))
    .map((s) => {
      const fTxt = getTransitSegmentFrequency(s, lang);
      const bits = [fTxt, s.firstLastService].filter(Boolean).join(' · ');
      const lbl = getTransitSegmentLabel(s, lang);
      return lbl ? `${lbl}: ${bits}` : bits;
    });

  // Collect per-segment stopCount + prevStation items for the collapsed Details drawer
  const rideCueRows = (Array.isArray(tc.segments) ? tc.segments : [])
    .filter((s) => s && isVehicleTransitMode(s.mode) && (s.stopCount || s.prevStation))
    .map((s) => {
      const lbl = getTransitSegmentLabel(s, lang) || s.mode;
      const stopCountStr = s.stopCount ? ui(lang, 'segStopCountBadge', { n: s.stopCount }) : '';
      const prevNm = s.prevStation ? formatPrevStationName(s.prevStation, lang) : '';
      const prevStr = prevNm ? ui(lang, 'segPrevStationBadge', { name: prevNm }) : '';
      return {
        color: s.lineColor || '',
        label: lbl,
        stopCountStr,
        prevStr
      };
    });

  const atomicSteps = buildTransitAtomicSteps(tc, lang, {
    fromTitle: bi(fromStop.title, lang),
    toTitle: bi(toStop.title, lang)
  });
  const isMultiStep = atomicSteps.length > 1;

  const plans = Array.isArray(tc.plans) && tc.plans.length > 1 ? tc.plans : null;
  const activePlanIdx = plans ? Math.max(0, Math.min(plans.length - 1, Number(tc.activePlanIndex || 0))) : 0;
  const activePlanLetter = getTransitPlanLetter(activePlanIdx);
  const isPlanPickerOpen = Boolean(plans && appState.expandedTransitPlans && appState.expandedTransitPlans[transitKey]);
  const isDetailsOpen = Boolean(appState.expandedTransitDetails && appState.expandedTransitDetails[transitKey]);

  const hasPositiveFare = typeof tc.fareLocal === 'number' && Number.isFinite(tc.fareLocal) && tc.fareLocal > 0;
  const hasFareBreakdown = Boolean(fareNoteStr || (hasPositiveFare && fullFareStr && fullFareStr !== fareChipText));
  const hasFreqInfo = Boolean(freqStr || firstLastStr || segServiceParts.length);
  const hasSecondaryDetails = Boolean(
    rideCueRows.length ||
      hasFareBreakdown ||
      hasFreqInfo ||
      schedDepStr ||
      nextBusStr ||
      extraNotesStr ||
      transitPdfs.length
  );

  // Build concise collapsed toggle label (hint fixed scheduled departure time if present!)
  const detailTags = [];
  if (schedDepHint) {
    detailTags.push(ui(lang, 'transitDetailsTagDep', { hint: schedDepHint }));
  }
  if (rideCueRows.length) {
    detailTags.push(ui(lang, 'transitDetailsTagStops'));
  }
  if (!schedDepHint && hasFreqInfo) {
    detailTags.push(ui(lang, 'transitDetailsTagFreq'));
  }
  if (extraNotesStr) {
    detailTags.push(ui(lang, 'transitDetailsTagTips'));
  }
  if (!detailTags.length && hasFareBreakdown) {
    detailTags.push(ui(lang, 'transitDetailsTagFare'));
  }
  if (transitPdfs.length) {
    detailTags.push(`${transitPdfs.length} PDF`);
  }
  const detailsToggleText = isDetailsOpen
    ? ui(lang, 'transitDetailsCollapse')
    : detailTags.length
      ? ui(lang, 'transitDetailsToggle', { tags: detailTags.slice(0, 3).join('・') })
      : ui(lang, 'transitDetailsTogglePlain');

  const renderStepRowInner = (step, stepNumOrNull) => {
    const isVeh = step.kind === 'vehicle';
    const isTr = step.kind === 'transfer';
    const col = isVeh && step.lineColor ? step.lineColor : '';
    const ink = col ? getContrastTextColor(col) : '';
    const badgeStyle = col
      ? ` style="background:${esc(col)};color:${esc(ink)};border-color:${esc(col)}"`
      : '';
    const rowCls = [
      'transit-step-item',
      isVeh ? 'is-vehicle' : (isTr ? 'is-transfer' : 'is-walk'),
      col ? 'has-line-color' : ''
    ]
      .filter(Boolean)
      .join(' ');
    const accentAttr = col ? ` style="--step-line-color:${esc(col)}"` : '';

    return (
      `<li class="${rowCls}"${accentAttr}>` +
        (stepNumOrNull != null
          ? `<span class="transit-step-num tabular">${stepNumOrNull}.</span>`
          : '') +
        '<div class="transit-step-body">' +
          `<span class="transit-step-badge${col ? ' is-colored' : ''}${isTr ? ' is-transfer' : ''}"${badgeStyle}>` +
            `${transitModeIcon(step.mode)}<span>${esc(step.actionTitle)}</span>` +
          '</span>' +
          (step.routeText
            ? `<span class="transit-step-route">${esc(step.routeText)}</span>`
            : '') +
          (step.durationLabel
            ? `<span class="transit-step-dur tabular">· ${esc(step.durationLabel)}</span>`
            : '') +
        '</div>' +
      '</li>'
    );
  };

  const stepsHtml = isMultiStep
    ? `<ol class="transit-step-list">${atomicSteps.map((st, idx) => renderStepRowInner(st, idx + 1)).join('')}</ol>`
    : `<ul class="transit-step-list is-single">${renderStepRowInner(atomicSteps[0], null)}</ul>`;

  let detailsDrawerHtml = '';
  if (hasSecondaryDetails && isDetailsOpen) {
    detailsDrawerHtml =
      '<div class="transit-details-drawer">' +
        (rideCueRows.length
          ? '<div class="transit-details-cues">' +
              rideCueRows
                .map(
                  (rc) =>
                    '<div class="transit-details-cue-row">' +
                      (rc.color ? `<span class="transit-cue-dot" style="background:${esc(rc.color)}"></span>` : '') +
                      `<span class="transit-cue-line">${esc(rc.label)}</span>` +
                      (rc.stopCountStr ? `<span class="transit-rich-stop-count tabular">${esc(rc.stopCountStr)}</span>` : '') +
                      (rc.prevStr ? `<span class="transit-prev-stop-chip">${esc(rc.prevStr)}</span>` : '') +
                    '</div>'
                )
                .join('') +
            '</div>'
          : '') +
        (schedDepStr || nextBusStr
          ? '<div class="transit-fixed-slot-box tabular">' +
              (schedDepStr
                ? `<div class="transit-fixed-slot-row"><strong>${iconHtml('clock')} ${esc(ui(lang, 'transitScheduledDepShort'))}:</strong> <span>${esc(schedDepStr)}</span></div>`
                : '') +
              (nextBusStr
                ? `<div class="transit-fixed-slot-row is-backup"><strong>${esc(ui(lang, 'transitNextBusShort'))}:</strong> <span>${esc(nextBusStr)}</span></div>`
                : '') +
            '</div>'
          : '') +
        (hasFareBreakdown || hasFreqInfo
          ? '<div class="transit-service-line tabular">' +
              (hasFareBreakdown
                ? `<span class="transit-service-chip is-fare">${esc(ui(lang, 'transitFareShort'))}: ${esc(fullFareStr || fareNoteStr)}</span>`
                : '') +
              (freqStr ? `<span class="transit-service-chip">${iconHtml('clock')} ${esc(ui(lang, 'transitFreqShort'))}: ${esc(freqStr)}</span>` : '') +
              (firstLastStr ? `<span class="transit-service-chip">${esc(ui(lang, 'transitFirstLastShort'))}: ${esc(firstLastStr)}</span>` : '') +
              (!freqStr && !firstLastStr && segServiceParts.length
                ? `<span class="transit-service-chip">${iconHtml('clock')} ${esc(segServiceParts.join(' · '))}</span>`
                : '') +
            '</div>'
          : '') +
        (extraNotesStr
          ? `<div class="transit-extra-note is-tips">${esc(extraNotesStr)}</div>`
          : '') +
        (transitPdfs.length
          ? '<div class="transit-pdf-chip-row">' +
              transitPdfs
                .map(
                  (pdf) =>
                    `<button type="button" class="transit-pdf-mini-chip" data-action="open-pdf" data-attachment-id="${esc(pdf.attachmentId || pdf.id)}" data-name="${esc(pdf.name)}" title="${esc(pdf.name)}">` +
                      '<span class="transit-pdf-mini-badge">PDF</span>' +
                      `<span class="transit-pdf-mini-name">${esc(pdf.name)}</span>` +
                    '</button>'
                )
                .join('') +
            '</div>'
          : '') +
      '</div>';
  }

  html +=
    `<div class="tl-row tl-transit-row${analysis.exceedsGap ? ' is-overrun' : ''}${isTransitFocused ? ' is-map-focus' : ''}" data-transit-key="${esc(transitKey)}">` +
      `<button type="button" class="spine-insert-btn" data-action="open-quick-insert" data-day="${esc(day.id)}" data-insert-index="${insertIndex}" data-start-min="${suggestedStart}" data-end-min="${suggestedEnd}" data-from-id="${esc(fromStop.id)}" data-to-id="${esc(toStop.id)}" title="${esc(ui(lang, 'quickInsertTitle'))}" aria-label="Insert stop or transit here">+</button>` +
      `<div class="transit-card${isMultiStep ? ' is-multistep' : ' is-simple'}${analysis.exceedsGap ? ' is-overrun' : ''}">` +
        '<div class="transit-card-head">' +
          '<div class="transit-card-head-left tabular">' +
            (headerClockText ? `<span class="transit-head-clock">${esc(headerClockText)}</span>` : '') +
            (plans
              ? `<button type="button" class="transit-plan-toggle-btn${isPlanPickerOpen ? ' is-open' : ''}" data-action="toggle-transit-plan-picker" data-transit-key="${esc(transitKey)}" aria-expanded="${isPlanPickerOpen ? 'true' : 'false'}">` +
                  `<span>${esc(ui(lang, 'transitPlanCompactBadge', { letter: activePlanLetter }))}</span>` +
                  `<span class="transit-plan-caret" aria-hidden="true">${isPlanPickerOpen ? '▴' : '▾'}</span>` +
                '</button>'
              : '') +
            (analysis.exceedsGap
              ? `<span class="transit-warn-badge">${iconHtml('alert')} ${esc(ui(lang, 'transitExceedsGapShort', { short: analysis.shortageMin }))}</span>`
              : '') +
          '</div>' +
          '<div class="transit-card-head-right">' +
            (fareChipText ? `<span class="transit-head-fare tabular">${esc(fareChipText)}</span>` : '') +
            (routeImages.length
              ? `<button type="button" class="transit-route-img-chip is-mini" data-action="open-transit-image-viewer" data-day="${esc(day.id)}" data-from-id="${esc(fromStop.id)}" data-to-id="${esc(toStop.id)}" title="${esc(ui(lang, 'viewRouteImgChip'))}">` +
                  (firstRouteUrl ? `<img class="transit-route-mini-thumb" src="${esc(firstRouteUrl)}" alt="">` : iconHtml('image')) +
                  (routeImages.length > 1 ? `<span class="tabular">${routeImages.length}</span>` : '') +
                '</button>'
              : '') +
            `<button type="button" class="transit-head-edit-btn" data-action="open-transit-editor" data-day="${esc(day.id)}" data-from-id="${esc(fromStop.id)}" data-to-id="${esc(toStop.id)}" title="${esc(ui(lang, 'transitEditTitle'))}" aria-label="${esc(ui(lang, 'transitEditTitle'))}">${iconHtml('edit')}</button>` +
            renderSplitMapButton({
              trip,
              lang,
              fromStop,
              toStop,
              mode: tc.mode || 'bus',
              compact: true,
              miniLabel: true,
              align: 'right'
            }) +
          '</div>' +
        '</div>' +
        (isPlanPickerOpen && plans
          ? '<div class="transit-plan-picker" role="listbox" aria-label="Transit Plans">' +
              `<div class="transit-plan-picker-head">${esc(ui(lang, 'transitPlanPickerTitle'))}</div>` +
              plans
                .map((pl, pIdx) => {
                  const letter = getTransitPlanLetter(pIdx);
                  const isAct = pIdx === activePlanIdx;
                  const plLabel = pl && pl.label ? bi(pl.label, lang) : '';
                  const plSegs = formatTransitSegmentsSummary(pl, lang);
                  const plText = pl && pl.text ? bi(pl.text, lang) : '';
                  const plDesc = plSegs || plText || ui(lang, 'transitPlanTab', { letter });
                  const plDurMin = parseTransitDurationMins(pl);
                  const plDurStr = pl && pl.duration && bi(pl.duration, lang)
                    ? bi(pl.duration, lang)
                    : (plDurMin > 0 ? formatDurationMins(plDurMin, lang) : '');
                  const plFareStr = formatTransitFareAmount(trip, pl, lang) || formatTransitFare(trip, pl, lang);
                  return (
                    `<button type="button" class="transit-plan-opt${isAct ? ' is-active' : ''}" role="option" aria-selected="${isAct ? 'true' : 'false'}" data-action="select-transit-plan" data-day="${esc(day.id)}" data-from-id="${esc(fromStop.id)}" data-to-id="${esc(toStop.id)}" data-plan-index="${pIdx}" data-transit-key="${esc(transitKey)}">` +
                      '<div class="transit-plan-opt-top">' +
                        '<div class="transit-plan-opt-left">' +
                          `<span class="transit-plan-letter${isAct ? ' is-active' : ''}">${esc(ui(lang, 'transitPlanTab', { letter }))}</span>` +
                          `<span class="transit-plan-opt-icon">${transitModeIcon(pl.mode)}</span>` +
                          (plLabel ? `<span class="transit-plan-opt-name">${esc(plLabel)}</span>` : '') +
                        '</div>' +
                        '<div class="transit-plan-opt-meta tabular">' +
                          (plDurStr ? `<span class="transit-plan-meta-chip">${esc(plDurStr)}</span>` : '') +
                          (plFareStr ? `<span class="transit-plan-meta-chip is-fare">${esc(plFareStr)}</span>` : '') +
                          (isAct ? `<span class="transit-plan-check" aria-label="${esc(ui(lang, 'transitPlanActiveTag'))}">${iconHtml('check')}</span>` : '') +
                        '</div>' +
                      '</div>' +
                      `<div class="transit-plan-opt-desc">${esc(plDesc)}</div>` +
                    '</button>'
                  );
                })
                .join('') +
            '</div>'
          : '') +
        stepsHtml +
        (hasSecondaryDetails
          ? '<div class="transit-details-bar">' +
              `<button type="button" class="transit-details-toggle-btn${isDetailsOpen ? ' is-open' : ''}" data-action="toggle-transit-details" data-transit-key="${esc(transitKey)}" aria-expanded="${isDetailsOpen ? 'true' : 'false'}">` +
                `<span>${esc(detailsToggleText)}</span>` +
                `<span class="transit-details-caret" aria-hidden="true">${isDetailsOpen ? '▴' : '▾'}</span>` +
              '</button>' +
            '</div>' +
            detailsDrawerHtml
          : '') +
        (analysis.exceedsGap
          ? `<div class="transit-overrun-note">${iconHtml('alert')} <span>${esc(ui(lang, 'transitExceedsGap', { short: analysis.shortageMin, gap: Math.max(0, analysis.gapMin || 0), dur: analysis.transitMin }))}</span></div>`
          : '') +
      '</div>' +
    '</div>';

  // Render post-transit leftover Free / Buffer slot (>= 15 min) if explicit transit left a gap after
  if (analysis.postBuffer) {
    html += renderBufferSlotRow(day.id, insertIndex, analysis.postBuffer, lang);
  }

  return html;
}

export function renderDayTimeline(trip, day) {
  const lang = appState.prefs.lang;
  const hotel = trip.hotel || {};
  const budget = computeBudgetSummary(trip);
  const dayBudget = computeDayBudget(trip, day);
  const det = detectDayConflicts(day, lang);
  const w = trip.weather || {};
  const weatherCache = appState.weatherCache[trip.id] || null;

  let weatherStr = `${w.seasonalTempHighC || '10'}° / ${w.seasonalTempLowC || '2'}°C · ${ui(lang, 'sunsetShortLabel')} ${w.sunset || '17:15'}`;
  if (weatherCache && weatherCache.daily && weatherCache.daily.time) {
    const idx = weatherCache.daily.time.indexOf(day.dateIso);
    if (idx !== -1) {
      weatherStr = `${Math.round(weatherCache.daily.temperature_2m_max[idx])}° / ${Math.round(weatherCache.daily.temperature_2m_min[idx])}°C · ${weatherCodeText(weatherCache.daily.weathercode[idx], lang)}`;
    }
  }

  const allDaysForHeader = trip.days || [];
  const headerDayIndex = Math.max(0, allDaysForHeader.findIndex((d) => d.id === day.id));
  const dayRouteBtnsHtml = renderDayGoogleRouteButtons(trip, day, headerDayIndex, lang, { compact: true });

  // Compact Context Strip (Copy Hotel Address + Pass badge, Weather + Zone, Budget Bar, Day Google Route)
  let html =
    '<section class="context-stack">' +
      '<div class="context-row">' +
        `<div class="context-hotel-name">${iconHtml('hotel')} <span>${esc(bi(hotel.name, lang))}</span></div>` +
        '<div class="pill-row">' +
          (hotel.nativeAddress
            ? `<button type="button" class="btn-icon-sq" style="width:30px;height:30px" data-action="copy" data-text="${esc(hotel.nativeAddress)}" title="${esc(ui(lang, 'copy'))}" aria-label="Copy Hotel Address">${iconHtml('copy')}</button>`
            : '') +
          (day.passBadge ? `<span class="pill pill-success">${esc(bi(day.passBadge, lang))}</span>` : '') +
        '</div>' +
      '</div>' +
      `<div class="context-row" data-action="open-sheet" data-sheet="weather" style="cursor:pointer">` +
        `<div class="context-weather-row">${iconHtml('weather')} <span>${esc(weatherStr)}</span></div>` +
        `<span class="pill">${esc(bi(day.zone, lang))}</span>` +
      '</div>' +
      (SHOW_BUDGET ? '<div class="context-row context-budget-row">' +
        '<div class="context-budget-top">' +
          `<strong>${esc(ui(lang, 'tripBudget'))}</strong>` +
          `<span class="tabular"><strong>${esc(formatMoneyFromHome(trip, budget.paidHome))}</strong> ${esc(ui(lang, 'actualLabel'))} / ${esc(formatMoneyFromHome(trip, budget.plannedHome))} ${esc(ui(lang, 'plannedLabel'))}</span>` +
        '</div>' +
        `<div class="progress-track"><div class="progress-fill" style="width:${budget.pct}%"></div></div>` +
        (dayBudget.plannedHome > 0
          ? `<div style="font-size:11.5px;color:var(--text-muted);display:flex;justify-content:space-between" class="tabular"><span>${esc(ui(lang, 'dayBudget'))}</span><span>${esc(formatMoneyFromHome(trip, dayBudget.actualHome))} / ${esc(formatMoneyFromHome(trip, dayBudget.plannedHome))}</span></div>`
          : '') +
      '</div>' : '') +
      (dayRouteBtnsHtml
        ? `<div class="context-row context-route-row"><div class="context-route-actions">${dayRouteBtnsHtml}</div></div>`
        : '') +
    '</section>';

  // Polished Day Header: Clean Date + Separate Weekday/Festival Note Badge, Wrapping Controls Row, Full-Width Theme Summary
  const isPhotoMode = appState.prefs.viewMode === 'photo';
  const photoSize = appState.prefs.photoSize || 'medium';
  const showQuickPhotoSize = Boolean(appState.prefs.showHeaderPhotoSize) && isPhotoMode;
  const rawDateLbl = bi(day.dateLabel, lang) || '';
  const parenMatch = rawDateLbl.match(/^(.*?)\s*([（(][^）)]+[）)])\s*$/);
  const dateMainPart = parenMatch ? parenMatch[1].trim() : rawDateLbl;
  const dateNotePart = parenMatch ? parenMatch[2].trim() : '';
  const dayMainTitle = `${ui(lang, 'dayPrefix')}${day.dayNumber}${ui(lang, 'daySuffix')}${dateMainPart ? ` · ${dateMainPart}` : ''}`;
  const dayThemeLine = `${bi(day.zone, lang)}${day.theme && bi(day.theme, lang) ? ` — ${bi(day.theme, lang)}` : ''}`;

  html +=
    '<div class="day-header-block">' +
      '<div class="day-header-title-row">' +
        `<h2 class="day-heading">${esc(dayMainTitle)}</h2>` +
        (dateNotePart ? `<span class="day-date-note-badge">${esc(dateNotePart)}</span>` : '') +
      '</div>' +
      '<div class="day-header-controls">' +
        `<button type="button" class="reorder-toggle-btn" data-action="open-day-anchors" data-day="${esc(day.id)}" title="${esc(ui(lang, 'dayAnchorsModalTitle'))}">` +
          `${iconHtml('anchorPin')} ${esc(ui(lang, 'dayAnchorsBtn'))}` +
        '</button>' +
        '<div class="view-mode-toggle" role="group" aria-label="View Mode">' +
          `<button type="button" class="view-mode-btn${!isPhotoMode ? ' active' : ''}" data-action="set-view-mode" data-mode="text">${esc(ui(lang, 'viewModeText'))}</button>` +
          `<button type="button" class="view-mode-btn${isPhotoMode ? ' active' : ''}" data-action="set-view-mode" data-mode="photo">${iconHtml('image')} ${esc(ui(lang, 'viewModePhoto'))}</button>` +
        '</div>' +
        (showQuickPhotoSize
          ? '<div class="photo-size-mini-seg" role="group" aria-label="Photo Size">' +
              `<button type="button" class="photo-size-mini-btn${photoSize === 'compact' ? ' active' : ''}" data-action="set-photo-size" data-size="compact" title="${esc(ui(lang, 'photoSizeCompact'))}">${esc(ui(lang, 'photoSizeCompactShort'))}</button>` +
              `<button type="button" class="photo-size-mini-btn${photoSize === 'medium' ? ' active' : ''}" data-action="set-photo-size" data-size="medium" title="${esc(ui(lang, 'photoSizeMedium'))}">${esc(ui(lang, 'photoSizeMediumShort'))}</button>` +
              `<button type="button" class="photo-size-mini-btn${photoSize === 'large' ? ' active' : ''}" data-action="set-photo-size" data-size="large" title="${esc(ui(lang, 'photoSizeLarge'))}">${esc(ui(lang, 'photoSizeLargeShort'))}</button>` +
            '</div>'
          : '') +
        `<button type="button" class="reorder-toggle-btn ${appState.reorderMode ? 'active' : ''}" data-action="toggle-reorder">` +
          `${iconHtml('reorder')} ${esc(appState.reorderMode ? ui(lang, 'reorderDone') : ui(lang, 'reorder'))}` +
        '</button>' +
      '</div>' +
      (dayThemeLine ? `<p class="day-theme">${esc(dayThemeLine)}</p>` : '') +
    '</div>';

  // Reorder Mode Active Banner
  if (appState.reorderMode) {
    html +=
      '<div class="reorder-banner">' +
        `<div class="reorder-banner-text">${esc(ui(lang, 'reorderBanner'))}</div>` +
        `<button type="button" class="btn btn-primary btn-sm" data-action="toggle-reorder">${esc(ui(lang, 'reorderDone'))}</button>` +
      '</div>';
  }

  // Conflict Detection Warning Banner
  if (det.conflicts.length > 0) {
    const firstConflict = det.conflicts[0];
    const offendingStop = (day.stops || []).find((s) => s.id === firstConflict.stopId);
    const safeDay = offendingStop ? findSafeDayForStop(trip, offendingStop, day.id, lang) : null;

    html +=
      '<div class="conflict-banner" role="alert">' +
        `<div class="conflict-banner-head">${iconHtml('alert')} <span>${esc(ui(lang, 'conflictTitle'))}</span></div>` +
        `<ul class="conflict-list">${det.conflicts.map((c) => `<li>${esc(c.message)}</li>`).join('')}</ul>` +
        '<div class="conflict-actions">' +
          (safeDay && offendingStop
            ? `<button type="button" class="btn btn-danger btn-sm" data-action="resolve-conflict" data-from="${esc(day.id)}" data-stop-id="${esc(offendingStop.id)}" data-to="${esc(safeDay.id)}">${esc(ui(lang, 'moveToSafeDay') + ui(lang, 'dayPrefix') + safeDay.dayNumber + ui(lang, 'daySuffix') + ' (' + bi(safeDay.dateLabel, lang) + ')')}</button>`
            : '') +
          (appState.undoStack.length
            ? `<button type="button" class="btn btn-sm" data-action="undo">${esc(ui(lang, 'undo'))}</button>`
            : '') +
        '</div>' +
      '</div>';
  }

  // Clock-Based Vertical Timetable Spine (with Optional Start From & End At Anchors)
  const stops = day.stops || [];
  const allDays = trip.days || [];
  const dayIndex = Math.max(0, allDays.findIndex((d) => d.id === day.id));
  const startAnchor = resolveDayAnchor(trip, day, dayIndex, allDays.length, 'start');
  const endAnchor = resolveDayAnchor(trip, day, dayIndex, allDays.length, 'end');
  const showStartAnchor = Boolean(startAnchor && !startAnchor.redundantWithAdjacent);
  const showEndAnchor = Boolean(endAnchor && !endAnchor.redundantWithAdjacent);

  html += `<div class="timeline-spine-wrap" id="timeline-list" data-day-id="${esc(day.id)}">`;

  if (showStartAnchor) {
    const firstStop = stops[0] || null;
    const startTc = firstStop ? findTransitConnector(day, startAnchor, firstStop) : null;
    html += renderAnchorCard(day, startAnchor, startTc, firstStop, lang);
    if (firstStop) {
      const virtualStartStop = {
        ...startAnchor,
        endMin: typeof startAnchor.timeMin === 'number' ? startAnchor.timeMin : null,
        status: 'pending'
      };
      const startAnalysis = analyzeTransitAndBuffer(virtualStartStop, firstStop, startTc, lang);
      html += renderTransitRow(trip, day, startAnchor, firstStop, 0, startTc, startAnalysis, lang);
    }
  }

  if (!stops.length) {
    html +=
      '<div class="tl-row">' +
        '<span class="tl-node is-buffer"></span>' +
        '<div class="buffer-slot-card">' +
          '<div class="buffer-slot-body">' +
            `<div class="buffer-slot-time tabular">09:00–18:00 · ${esc(ui(lang, 'freeBufferTitle'))}</div>` +
            `<div class="buffer-slot-sub">${esc(ui(lang, 'freeBufferSub'))}</div>` +
          '</div>' +
          `<button type="button" class="buffer-add-btn" data-action="open-add-activity" data-day="${esc(day.id)}" data-insert-index="0" data-start-min="540" data-end-min="660">${esc(ui(lang, 'addSlotBtn'))}</button>` +
        '</div>' +
      '</div>' +
      '<div class="tl-row tl-end-insert">' +
        `<button type="button" class="spine-insert-btn" data-action="open-quick-insert" data-day="${esc(day.id)}" data-insert-index="0" data-start-min="540" data-end-min="660" title="${esc(ui(lang, 'quickInsertTitle'))}" aria-label="Insert from Directory">+</button>` +
        `<button type="button" class="tl-end-insert-label" data-action="open-quick-insert" data-day="${esc(day.id)}" data-insert-index="0" data-start-min="540" data-end-min="660">${esc(ui(lang, 'quickInsertTitle'))}</button>` +
      '</div>';
  } else {
    let lastActiveStop = null;

    stops.forEach((stop, idx) => {
      html += renderStopCard(trip, day, stop, {
        index: idx,
        hasConflict: Boolean(det.conflictStopIds[stop.id]),
        lang
      });

      if (stop.status !== 'skipped') {
        lastActiveStop = stop;
      }

      if (idx < stops.length - 1) {
        const nextStop = stops[idx + 1];
        const tc = findTransitConnector(day, stop, nextStop);

        // When bridging past a skipped stop to the next active stop, use the last active stop's end time
        // so the freed window (>= 15 min) shows accurately as a dashed Free / Buffer slot.
        const effectivePrev = stop.status === 'skipped' && lastActiveStop ? lastActiveStop : stop;
        const analysis = analyzeTransitAndBuffer(effectivePrev, nextStop, tc, lang);

        html += renderTransitRow(trip, day, stop, nextStop, idx + 1, tc, analysis, lang);
      }
    });

    const lastStop = stops[stops.length - 1];
    const endStart = typeof lastStop.endMin === 'number' ? Math.min(1320, lastStop.endMin + 15) : 1140;
    const endFinish = Math.min(1380, endStart + 60);

    if (showEndAnchor) {
      const endTc = findTransitConnector(day, lastStop, endAnchor);
      const virtualEndStop = {
        ...endAnchor,
        startMin: typeof endAnchor.timeMin === 'number' ? endAnchor.timeMin : null,
        status: 'pending'
      };
      const effectiveLast = lastStop.status === 'skipped' && lastActiveStop ? lastActiveStop : lastStop;
      const endAnalysis = analyzeTransitAndBuffer(effectiveLast, virtualEndStop, endTc, lang);
      html += renderTransitRow(trip, day, lastStop, endAnchor, stops.length, endTc, endAnalysis, lang);
      html += renderAnchorCard(day, endAnchor, endTc, effectiveLast, lang);
    } else {
      // End-of-day inline '+' insert row
      html +=
        '<div class="tl-row tl-end-insert">' +
          `<button type="button" class="spine-insert-btn" data-action="open-quick-insert" data-day="${esc(day.id)}" data-insert-index="${stops.length}" data-start-min="${endStart}" data-end-min="${endFinish}" title="${esc(ui(lang, 'quickInsertTitle'))}" aria-label="Insert stop at end">+</button>` +
          `<button type="button" class="tl-end-insert-label" data-action="open-quick-insert" data-day="${esc(day.id)}" data-insert-index="${stops.length}" data-start-min="${endStart}" data-end-min="${endFinish}">${esc(ui(lang, 'addEndSlotBtn'))}</button>` +
        '</div>';
    }
  }

  if (showEndAnchor && !stops.length) {
    html += renderAnchorCard(day, endAnchor, null, null, lang);
  }

  html += '</div>';

  // Collapsible Rainy-Day / Low-Energy Fallback Drawer
  if (day.fallback) {
    const fbOpen = Boolean(appState.expandedFallbacks[day.id]);
    html +=
      '<section class="fallback-drawer">' +
        `<button type="button" class="fallback-trigger" data-action="toggle-fallback" data-day="${esc(day.id)}">` +
          '<div style="display:flex;align-items:center;gap:10px;min-width:0">' +
            `<span class="card-icon-badge">${iconHtml('umbrella')}</span>` +
            '<div style="min-width:0">' +
              `<div style="font-size:14px;font-weight:700;color:var(--text-primary)">${esc(ui(lang, 'fallbackTitle'))}</div>` +
              `<div style="font-size:12px;color:var(--text-secondary)">${esc(bi(day.fallback.summary, lang) || ui(lang, 'fallbackSub'))}</div>` +
            '</div>' +
          '</div>' +
          (fbOpen ? iconHtml('chevronUp') : iconHtml('chevronDown')) +
        '</button>';

    if (fbOpen) {
      html +=
        '<div class="fallback-body">' +
          `<div class="detail-kv" style="margin-top:9px"><strong>${esc(ui(lang, 'fallbackRiskLabel'))}</strong> <span>${esc(bi(day.fallback.risk, lang))}</span></div>` +
          (day.fallback.swaps || [])
            .map(
              (sw) =>
                '<div class="fallback-swap-card">' +
                  `<div style="font-weight:700;font-size:13.5px">${esc(bi(sw.name, lang))}</div>` +
                  (sw.nativeName ? `<div style="font-size:12.5px;font-weight:600;color:var(--accent-primary);margin-top:2px">${esc(sw.nativeName)}</div>` : '') +
                  `<div class="card-sub" style="margin-top:4px">${esc(bi(sw.note, lang))}</div>` +
                  '<div class="pill-row" style="margin-top:6px">' +
                    (sw.cost ? `<span class="pill">${esc(bi(sw.cost, lang))}</span>` : '') +
                    (sw.hours ? `<span class="pill">${esc(bi(sw.hours, lang))}</span>` : '') +
                  '</div>' +
                '</div>'
            )
            .join('') +
        '</div>';
    }
    html += '</section>';
  }

  return html;
}
