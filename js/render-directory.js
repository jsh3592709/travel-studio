// ============================================================================
// Travel Studio v3 — 4-Category Place Directory Renderer (Phase 2)
// Categories: Hotel | Restaurant | Play/Activities | Other
// Two-way synced with Day Timetables: edit, delete, auto-find location,
// or assign directly to any Day/date.
// ============================================================================

import { bi, biSecondary, CATEGORIES, categoryIcon, categoryLabel, esc, iconHtml, ui } from './i18n.js';
import { buildCropImgStyle, formatStopPriceBadge, getStopClockRange } from './format.js';
import { getStopPlaceKey } from './schema.js';
import { renderSplitMapButton, renderSplitSearchButton } from './maps.js';
import { getMediaUrl, getStopCoverPhoto } from './media.js';
import { formatCoordsShort } from './places.js';
import { appState } from './state.js';

function formatOccurrencesSummary(occurrences, lang) {
  if (!occurrences.length) return ui(lang, 'unassigned');
  if (occurrences.length === 1) {
    const occ = occurrences[0];
    return `${ui(lang, 'dayPrefix')}${occ.dayNumber}${ui(lang, 'daySuffix')}${occ.clock ? ` · ${occ.clock.split('–')[0]}` : ''}`;
  }
  const byDay = new Map();
  occurrences.forEach((occ) => {
    const prev = byDay.get(occ.dayNumber) || 0;
    byDay.set(occ.dayNumber, prev + 1);
  });
  return Array.from(byDay.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([dayNum, count]) => `${ui(lang, 'dayPrefix')}${dayNum}${ui(lang, 'daySuffix')}${count > 1 ? ` ×${count}` : ''}`)
    .join(', ');
}

export function collectDirectoryEntries(trip, lang) {
  const byKey = new Map();
  const entries = [];

  if (trip.hotel && trip.hotel.name) {
    const hotelEntry = {
      isHotelBase: true,
      placeKey: 'hotel-base',
      id: 'hotel-base',
      category: 'hotel',
      title: trip.hotel.name,
      subtitle: trip.hotel.roomType,
      nativeName: trip.hotel.nativeName || '',
      nativeAddress: trip.hotel.nativeAddress || '',
      mapQuery: trip.hotel.mapQuery || trip.hotel.nativeAddress || trip.hotel.nativeName,
      occurrences: [],
      unassignedStop: null,
      assignedDayId: 'overview',
      stop: null
    };
    byKey.set('hotel-base', hotelEntry);
    entries.push(hotelEntry);
  }

  (trip.days || []).forEach((day) => {
    (day.stops || []).forEach((stop) => {
      const key = getStopPlaceKey(stop);
      const clock = getStopClockRange(stop);
      const occ = {
        dayId: day.id,
        dayNumber: day.dayNumber,
        dateLabel: day.dateLabel,
        clock,
        stop
      };
      if (byKey.has(key)) {
        const existing = byKey.get(key);
        existing.occurrences.push(occ);
        if (!existing.stop && !existing.isHotelBase) {
          existing.stop = stop;
          existing.assignedDayId = day.id;
        }
      } else {
        const entry = {
          isHotelBase: false,
          placeKey: key,
          id: stop.id,
          category: stop.category || 'activity',
          title: stop.title,
          subtitle: stop.subtitle,
          nativeName: stop.nativeName || '',
          nativeAddress: stop.nativeAddress || '',
          mapQuery: stop.mapQuery || stop.nativeAddress || stop.nativeName || bi(stop.title, lang),
          occurrences: [occ],
          unassignedStop: null,
          assignedDayId: day.id,
          stop
        };
        byKey.set(key, entry);
        entries.push(entry);
      }
    });
  });

  (trip.unassignedPlaces || []).forEach((stop) => {
    const key = getStopPlaceKey(stop);
    if (byKey.has(key)) {
      const existing = byKey.get(key);
      if (!existing.unassignedStop) existing.unassignedStop = stop;
      if (!existing.stop && !existing.isHotelBase) existing.stop = stop;
      return;
    }
    const entry = {
      isHotelBase: false,
      placeKey: key,
      id: stop.id,
      category: stop.category || 'activity',
      title: stop.title,
      subtitle: stop.subtitle,
      nativeName: stop.nativeName || '',
      nativeAddress: stop.nativeAddress || '',
      mapQuery: stop.mapQuery || stop.nativeAddress || stop.nativeName || bi(stop.title, lang),
      occurrences: [],
      unassignedStop: stop,
      assignedDayId: null,
      stop
    };
    byKey.set(key, entry);
    entries.push(entry);
  });

  entries.forEach((entry) => {
    if (entry.isHotelBase) {
      const baseLbl = `${ui(lang, 'dayPrefix')}1–${(trip.days || []).length}${ui(lang, 'daySuffix')} · ${ui(lang, 'hotelBaseTag')}`;
      entry.assignmentLabel = entry.occurrences.length
        ? `${baseLbl} · +${formatOccurrencesSummary(entry.occurrences, lang)}`
        : baseLbl;
    } else {
      entry.assignmentLabel = formatOccurrencesSummary(entry.occurrences, lang);
    }
  });

  return entries;
}

function renderDirectoryCard(trip, entry, lang) {
  const occurrences = entry.occurrences || [];
  const isAssigned = entry.isHotelBase || occurrences.length > 0;
  const isMulti = occurrences.length > 1;
  const stop = entry.stop || entry.unassignedStop;
  const mapTarget = entry.isHotelBase ? trip.hotel : stop;
  const secTitle = biSecondary(entry.title, lang);
  const fromContainer = occurrences.length > 0 ? occurrences[0].dayId : (entry.isHotelBase ? 'overview' : 'unassigned');
  const isPinned = mapTarget && mapTarget.locationStatus === 'pinned' && typeof mapTarget.lat === 'number' && typeof mapTarget.lng === 'number';
  const isUnassignedCollapsible = !isAssigned && Boolean(stop);
  const isDirExpanded = !isUnassignedCollapsible || Boolean(appState.expandedDirItems[stop.id]);

  // Keep Unassigned places compact/collapsed by default so long lists stay clean
  if (isUnassignedCollapsible && !isDirExpanded) {
    return (
      `<div class="dir-compact-row${appState.highlightStopId === stop.id ? ' is-map-focus' : ''}" data-action="toggle-dir-item" data-stop-id="${esc(stop.id)}" role="button" tabindex="0" aria-expanded="false">` +
        `<span class="dir-cat-tile is-compact ${esc(entry.category)}">${categoryIcon(entry.category)}</span>` +
        '<div class="dir-compact-body">' +
          `<div class="dir-compact-title">${esc(bi(entry.title, lang))}</div>` +
          (entry.nativeName || secTitle
            ? `<div class="dir-compact-sub">${esc(entry.nativeName || secTitle)}</div>`
            : '') +
        '</div>' +
        `<span class="pill pill-outline" style="flex-shrink:0;font-size:11px;padding:2.5px 8px">${esc(entry.assignmentLabel)}</span>` +
        `<span class="dir-compact-chevron" aria-hidden="true">${iconHtml('chevronDown')}</span>` +
      '</div>'
    );
  }

  let extraPills = '';
  if (stop) {
    if (isPinned) {
      extraPills += `<span class="pill pill-success tabular">${iconHtml('pin')} ${esc(ui(lang, 'locationPinned'))} · ${esc(formatCoordsShort(stop.lat, stop.lng))}</span>`;
    } else {
      extraPills += `<span class="pill pill-outline">${iconHtml('pin')} ${esc(ui(lang, 'locationUnpinned'))}</span>`;
    }
    if (isMulti) {
      extraPills += `<span class="pill pill-tint tabular">${esc(ui(lang, 'repeatBadgeCount', { n: occurrences.length }))}</span>`;
    }
    if (stop.costStatus === 'paid' || stop.costStatus === 'pass_covered') {
      extraPills += `<span class="pill pill-success tabular">${iconHtml('checkCircle')} ${esc(bi(stop.bookingFlag, lang) || formatStopPriceBadge(trip, stop))}</span>`;
    } else if ((stop.plannedCostLocal || 0) > 0 || (stop.plannedCostHome || 0) > 0) {
      extraPills += `<span class="pill tabular">${esc(formatStopPriceBadge(trip, stop))}</span>`;
    }
    if (stop.advisory) {
      extraPills += `<span class="pill pill-warning">${iconHtml('alert')} ${esc(bi(stop.advisory, lang).slice(0, 38))}</span>`;
    }
    if (stop.rules && Array.isArray(stop.rules.closedDaysOfWeek) && stop.rules.closedDaysOfWeek.length) {
      const wdNames = lang === 'zh-Hant' ? ['日', '一', '二', '三', '四', '五', '六'] : ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
      const closedLbl = stop.rules.closedDaysOfWeek.map((w) => wdNames[w]).join('/');
      extraPills += `<span class="pill pill-danger">${lang === 'zh-Hant' ? `逢週${closedLbl}休` : `Closed ${closedLbl}`}</span>`;
    }
  }

  const cardClasses = ['dir-place-card'];
  if (isUnassignedCollapsible) cardClasses.push('is-unassigned-expanded');
  if (stop && appState.highlightStopId === stop.id) cardClasses.push('is-map-focus');

  const isPhotoMode = appState.prefs.viewMode === 'photo';
  const photoSize = appState.prefs.photoSize || 'medium';
  const photoFit = (appState.prefs.photoFit && appState.prefs.photoFit[photoSize]) || (photoSize === 'large' ? 'fit' : 'crop');
  const coverPhoto = isPhotoMode ? getStopCoverPhoto(mapTarget) : null;
  const coverUrl = coverPhoto ? getMediaUrl(coverPhoto.attachmentId) : '';
  const coverStyle = coverPhoto ? buildCropImgStyle(coverPhoto.crop, photoFit === 'crop') : '';
  const photoCount = mapTarget && Array.isArray(mapTarget.photos) ? mapTarget.photos.length : 0;
  const photoContainerAttr = entry.isHotelBase ? 'hotel-base' : fromContainer;
  const photoStopIdAttr = entry.isHotelBase ? 'hotel-base' : (stop ? stop.id : '');

  const dirTopRowHtml =
    '<div class="dir-card-top">' +
      '<div class="dir-card-left">' +
        (!isPhotoMode || photoSize === 'large' || (!coverUrl && entry.isHotelBase)
          ? `<span class="dir-cat-tile ${esc(entry.category)}">${categoryIcon(entry.category)}</span>`
          : '') +
        '<div style="min-width:0;flex:1">' +
          `<h3 class="dir-place-title">${esc(bi(entry.title, lang))}</h3>` +
          (secTitle ? `<div class="dir-place-sub">${esc(secTitle)}</div>` : '') +
          (entry.subtitle && bi(entry.subtitle, lang) ? `<div class="dir-place-sub">${esc(bi(entry.subtitle, lang))}</div>` : '') +
        '</div>' +
      '</div>' +
      '<div class="dir-card-top-right">' +
        `<span class="pill ${isAssigned ? 'pill-tint' : 'pill-outline'} tabular" style="flex-shrink:0">${esc(entry.assignmentLabel)}</span>` +
        (isUnassignedCollapsible
          ? `<button type="button" class="stop-edit-icon-btn" data-action="toggle-dir-item" data-stop-id="${esc(stop.id)}" aria-label="Collapse">${iconHtml('chevronUp')}</button>`
          : '') +
      '</div>' +
    '</div>';

  let headerBlockHtml = dirTopRowHtml;
  if (isPhotoMode) {
    if (photoSize === 'large') {
      const bannerHtml = coverUrl
        ? `<button type="button" class="photo-mode-banner dir-photo-banner is-fit-${esc(photoFit)}" data-action="open-stop-photo-viewer" data-container="${esc(photoContainerAttr)}" data-stop-id="${esc(photoStopIdAttr)}" data-attachment-id="${esc(coverPhoto.attachmentId)}" aria-label="${esc(bi(entry.title, lang))}">` +
            `<img src="${esc(coverUrl)}" alt="${esc(bi(entry.title, lang))}" loading="lazy"${coverStyle ? ` style="${esc(coverStyle)}"` : ''}>` +
            (photoCount > 1 ? `<span class="photo-thumb-count tabular">${photoCount}</span>` : '') +
          '</button>'
        : !entry.isHotelBase && stop
          ? `<button type="button" class="photo-mode-banner dir-photo-banner is-empty" data-action="trigger-stop-photo-upload" data-container="${esc(fromContainer)}" data-stop-id="${esc(stop.id)}" title="${esc(ui(lang, 'uploadPhotoBtn'))}">` +
              iconHtml('camera') +
              `<span>${esc(ui(lang, 'addCoverPhotoHint'))}</span>` +
            '</button>'
          : '';
      headerBlockHtml = bannerHtml + dirTopRowHtml;
    } else if (coverUrl || (!entry.isHotelBase && stop)) {
      const thumbHtml = coverUrl
        ? `<button type="button" class="photo-mode-thumb is-size-${esc(photoSize)} is-fit-${esc(photoFit)}" data-action="open-stop-photo-viewer" data-container="${esc(photoContainerAttr)}" data-stop-id="${esc(photoStopIdAttr)}" data-attachment-id="${esc(coverPhoto.attachmentId)}" aria-label="${esc(bi(entry.title, lang))}">` +
            `<img src="${esc(coverUrl)}" alt="${esc(bi(entry.title, lang))}" loading="lazy"${coverStyle ? ` style="${esc(coverStyle)}"` : ''}>` +
            (photoCount > 1 ? `<span class="photo-thumb-count tabular">${photoCount}</span>` : '') +
          '</button>'
        : `<button type="button" class="photo-mode-thumb is-size-${esc(photoSize)} is-empty" data-action="trigger-stop-photo-upload" data-container="${esc(fromContainer)}" data-stop-id="${esc(stop.id)}" title="${esc(ui(lang, 'uploadPhotoBtn'))}">` +
            iconHtml('camera') +
            `<span>${esc(ui(lang, 'addCoverPhotoHint'))}</span>` +
          '</button>';
      headerBlockHtml =
        `<div class="photo-mode-head is-size-${esc(photoSize)}">` +
          thumbHtml +
          `<div class="photo-mode-main">${dirTopRowHtml}</div>` +
        '</div>';
    }
  }

  let html =
    `<article class="${cardClasses.join(' ')}"${stop ? ` data-stop-id="${esc(stop.id)}"` : ''}>` +
      headerBlockHtml;

  if (entry.nativeName || entry.nativeAddress) {
    html +=
      '<div class="native-box" style="margin-top:0;padding:7px 10px">' +
        '<div style="min-width:0">' +
          `<div class="native-box-text" style="font-size:13.5px">${esc(entry.nativeName || entry.nativeAddress)}</div>` +
          (entry.nativeName && entry.nativeAddress ? `<div class="card-sub" style="font-size:11.5px">${esc(entry.nativeAddress)}</div>` : '') +
        '</div>' +
        `<button type="button" class="btn btn-sm" data-action="copy" data-text="${esc(entry.nativeAddress || entry.nativeName)}">${iconHtml('copy')} ${esc(ui(lang, 'copy'))}</button>` +
      '</div>';
  }

  if (extraPills) {
    html += `<div class="pill-row">${extraPills}</div>`;
  }

  if (occurrences.length > 1) {
    html +=
      '<div class="dir-visits-row">' +
        `<span class="dir-visits-label">${esc(ui(lang, 'scheduledVisitsLabel'))}:</span>` +
        occurrences
          .map(
            (occ) =>
              `<button type="button" class="dir-visit-chip tabular" data-action="map-jump-stop" data-day="${esc(occ.dayId)}" data-stop-id="${esc(occ.stop.id)}">` +
                `${esc(ui(lang, 'dayPrefix') + occ.dayNumber + ui(lang, 'daySuffix'))}${occ.clock ? ` · ${esc(occ.clock.split('–')[0])}` : ''}` +
              '</button>'
          )
          .join('') +
      '</div>';
  }

  html += '<div class="dir-card-bottom">';
  html += '<div class="pill-row">';
  if (mapTarget && (entry.mapQuery || (typeof mapTarget.lat === 'number' && typeof mapTarget.lng === 'number'))) {
    html += renderSplitMapButton({ trip, lang, stop: mapTarget, compact: true, align: 'left' });
  }
  if (stop) {
    html += renderSplitSearchButton({ trip, lang, stop, containerId: fromContainer, compact: true, align: 'left' });
  }
  if (entry.isHotelBase) {
    html += `<button type="button" class="btn btn-sm" data-action="select-tab" data-tab="overview">${esc(ui(lang, 'overview'))}</button>`;
  } else if (stop) {
    html += `<button type="button" class="btn btn-sm" data-action="open-activity-editor" data-container="${esc(fromContainer)}" data-stop-id="${esc(stop.id)}">${iconHtml('edit')} ${esc(ui(lang, 'editBtn'))}</button>`;
    if (!isPinned) {
      html += `<button type="button" class="btn btn-sm" data-action="auto-find-stop" data-container="${esc(fromContainer)}" data-stop-id="${esc(stop.id)}">${iconHtml('crosshair')} ${esc(ui(lang, 'autoFindLocationBtn'))}</button>`;
    }
    if (occurrences.length === 1) {
      html += `<button type="button" class="btn btn-sm" data-action="map-jump-stop" data-day="${esc(occurrences[0].dayId)}" data-stop-id="${esc(occurrences[0].stop.id)}">${esc(ui(lang, 'jumpToDay'))}</button>`;
    }
  }
  html += '</div>';

  // Schedule controls: Repeatable "+ Add to Day..." for all places, plus Move/Unassign when single-occurrence
  html += '<div class="dir-schedule-controls">';
  if (entry.isHotelBase) {
    html +=
      `<select class="dir-assign-select" data-action="add-place-occurrence" data-source-container="hotel-base" data-stop-id="hotel-base">` +
        `<option value="">+ ${esc(ui(lang, 'addAnotherVisitBtn'))}</option>` +
        (trip.days || [])
          .map(
            (d) =>
              `<option value="${esc(d.id)}">${esc(ui(lang, 'dayPrefix') + d.dayNumber + ui(lang, 'daySuffix') + ' · ' + bi(d.dateLabel, lang))}</option>`
          )
          .join('') +
      '</select>';
  } else if (stop) {
    if (occurrences.length === 0) {
      html +=
        `<select class="dir-assign-select" data-action="move-day-select" data-from="unassigned" data-stop-id="${esc(stop.id)}">` +
          `<option value="">+ ${esc(ui(lang, 'addToDay'))}</option>` +
          (trip.days || [])
            .map(
              (d) =>
                `<option value="${esc(d.id)}">${esc(ui(lang, 'dayPrefix') + d.dayNumber + ui(lang, 'daySuffix') + ' · ' + bi(d.dateLabel, lang))}</option>`
            )
            .join('') +
        '</select>';
    } else {
      html +=
        `<select class="dir-assign-select" data-action="add-place-occurrence" data-source-container="${esc(fromContainer)}" data-stop-id="${esc(stop.id)}">` +
          `<option value="">+ ${esc(ui(lang, 'addAnotherVisitBtn'))}</option>` +
          (trip.days || [])
            .map(
              (d) =>
                `<option value="${esc(d.id)}">${esc(ui(lang, 'dayPrefix') + d.dayNumber + ui(lang, 'daySuffix') + ' · ' + bi(d.dateLabel, lang))}</option>`
            )
            .join('') +
        '</select>';
      if (occurrences.length === 1) {
        html +=
          `<select class="move-day-select" data-action="move-day-select" data-from="${esc(fromContainer)}" data-stop-id="${esc(stop.id)}">` +
            `<option value="">${esc(ui(lang, 'moveToDay'))}</option>` +
            (trip.days || [])
              .map(
                (d) =>
                  `<option value="${esc(d.id)}"${d.id === fromContainer ? ' disabled' : ''}>${esc(ui(lang, 'dayPrefix') + d.dayNumber + ui(lang, 'daySuffix') + ' · ' + bi(d.dateLabel, lang))}</option>`
              )
              .join('') +
            `<option value="unassigned">${esc(ui(lang, 'moveToDirectory'))}</option>` +
          '</select>';
      }
    }
  }
  html += '</div>';

  html += '</div></article>';
  return html;
}

export function renderDirectory(trip) {
  const lang = appState.prefs.lang;
  const activeCat = appState.dirCategory || 'all';
  const allEntries = collectDirectoryEntries(trip, lang);

  const counts = { all: allEntries.length, hotel: 0, restaurant: 0, activity: 0, other: 0 };
  allEntries.forEach((e) => {
    if (counts[e.category] !== undefined) counts[e.category]++;
  });

  const defaultNewCat = activeCat !== 'all' ? activeCat : 'activity';
  const isPhotoMode = appState.prefs.viewMode === 'photo';
  const photoSize = appState.prefs.photoSize || 'medium';
  const showQuickPhotoSize = Boolean(appState.prefs.showHeaderPhotoSize) && isPhotoMode;

  let html =
    '<div class="dir-header-row">' +
      `<h2 class="day-heading">${esc(ui(lang, 'dirTitle'))}</h2>` +
      '<div class="dir-header-actions">' +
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
        `<button type="button" class="btn btn-primary btn-sm" data-action="open-add-activity" data-day="unassigned" data-category="${esc(defaultNewCat)}">${iconHtml('plus')} ${esc(ui(lang, 'dirAddPlace'))}</button>` +
      '</div>' +
    '</div>' +
    '<div class="dir-filter-strip" role="tablist" aria-label="Category Filter">' +
      `<button type="button" class="dir-filter-pill ${activeCat === 'all' ? 'active' : ''}" data-action="set-dir-cat" data-cat="all">${esc(ui(lang, 'dirAll'))} (${counts.all})</button>` +
      CATEGORIES.map(
        (c) =>
          `<button type="button" class="dir-filter-pill ${activeCat === c ? 'active' : ''}" data-action="set-dir-cat" data-cat="${c}">${categoryIcon(c)} ${esc(categoryLabel(lang, c))} (${counts[c]})</button>`
      ).join('') +
    '</div>';

  const visibleCats = activeCat === 'all' ? CATEGORIES : [activeCat];
  let renderedAny = false;

  visibleCats.forEach((cat) => {
    const items = allEntries.filter((e) => e.category === cat);
    if (!items.length && activeCat === 'all') return;
    renderedAny = true;

    const countText =
      lang === 'en' ? `${items.length} ${items.length === 1 ? 'place' : 'places'}` : ui(lang, 'placesCount', { n: items.length });
    html +=
      '<div class="dir-section-head">' +
        `<div class="dir-section-title"><span style="color:var(--cat-${cat});display:inline-flex">${categoryIcon(cat)}</span> ${esc(categoryLabel(lang, cat))}</div>` +
        `<span class="dir-section-count tabular">${esc(countText)}</span>` +
      '</div>';

    if (!items.length) {
      html += `<div class="card-low" style="text-align:center;color:var(--text-muted);font-size:13px">${esc(ui(lang, 'dirEmpty'))}</div>`;
    } else {
      items.forEach((entry) => {
        html += renderDirectoryCard(trip, entry, lang);
      });
    }
  });

  if (!renderedAny) {
    html += `<div class="card" style="text-align:center;color:var(--text-muted)">${esc(ui(lang, 'dirEmpty'))}</div>`;
  }

  return html;
}
