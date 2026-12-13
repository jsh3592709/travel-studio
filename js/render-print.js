// ============================================================================
// Travel Studio v3 — Synced A4 Print / PDF Document Renderer
// ============================================================================

import { bi, biSecondary, categoryLabel, esc, I18N, ui } from './i18n.js';
import {
  computeBudgetSummary,
  SHOW_BUDGET,
  fmtNumber,
  formatDurationMins,
  formatPrevStationName,
  formatStopPriceBadge,
  formatTransitFare,
  formatTransitSegmentsSummary,
  formatTransitStationsSummary,
  getContrastTextColor,
  getStopClockRange,
  getStopDurationChip,
  getStopPlannedHome,
  getTransitClockLabel,
  getTransitNextBusBackup,
  getTransitPlanLetter,
  getTransitScheduledDepartures,
  getTransitSegmentLabel,
  homeCur,
  homeSym,
  isMetroMode,
  localCur,
  localToHome,
  minutesToClock,
  parseTransitDurationMins,
  resolveTransferBetweenVehicles
} from './format.js';
import { END_ANCHOR_ID, isVehicleTransitMode, resolveDayAnchor, START_ANCHOR_ID } from './schema.js';
import { getCachedDataUrl, getMediaUrl, getStopCoverPhoto } from './media.js';

function printPayMethodText(lang, method) {
  const map = {
    any: 'payAny',
    card: 'payCard',
    cash_only: 'payCashOnly',
    prepaid: 'payPrepaid',
    pass: 'payPass'
  };
  return ui(lang, map[method] || 'payAny');
}

function resolveCoverImageSrc(stop, coverDataMap) {
  const cover = getStopCoverPhoto(stop);
  if (!cover || !cover.attachmentId) return '';
  const id = cover.attachmentId;
  if (coverDataMap && coverDataMap[id]) return coverDataMap[id];
  return getCachedDataUrl(id) || getMediaUrl(id) || '';
}

export function renderPrintDocument(trip, langOverride, coverDataMap = null) {
  const root = document.getElementById('print-root');
  if (!root || !trip) return;
  const L = langOverride || trip.defaultLang || 'zh-Hant';
  const u = (k, v) => ui(L, k, v);
  const b = (val) => bi(val, L);
  const b2 = (val) => biSecondary(val, L);

  const flights = trip.flights || {};
  const hotel = trip.hotel || {};
  const passes = trip.passes || [];
  const w = trip.weather || {};
  const budget = computeBudgetSummary(trip);
  const fixedItems = (trip.budget && trip.budget.fixedItems) || [];

  let html =
    '<div class="pr-header">' +
      '<div>' +
        `<h1 class="pr-title">${esc(b(trip.title))}</h1>` +
        `<p class="pr-subtitle">${esc(b(trip.dateRange))} · ${esc(u('printGeneratedNote'))}</p>` +
      '</div>' +
      '<div class="pr-meta-right tabular">' +
        `<div>FX: ${fmtNumber(trip.fxRate)} ${esc(localCur(trip))} = 1 ${esc(homeCur(trip))}</div>` +
        `<div>${esc((trip.destination && trip.destination.timezone) || '')} / ${esc((trip.home && trip.home.timezone) || 'HKT')}</div>` +
      '</div>' +
    '</div>';

  // Section 1: Overview
  html += `<div class="pr-section-title">${esc(u('printSectionOverview'))}</div>`;
  html += '<div class="pr-grid-2">';

  const transportHeading = (flights.transportMode && flights.transportMode !== 'plane') ? u('overviewTransportTitle') : u('flights');
  html += `<div class="pr-card"><strong>${esc(transportHeading)}</strong> (${esc(b(flights.status))}${SHOW_BUDGET ? ` · ${esc(`${homeSym(trip)} ${fmtNumber(Math.round(flights.paidHome || 0))}`)}` : ''})`;
  (flights.legs || []).forEach((leg) => {
    if (!leg || typeof leg !== 'object') return;
    html += `<div class="pr-notes tabular"><strong>${esc(b(leg.type))} ${esc(leg.flightNo || '')}:</strong> ${esc(b(leg.date))} · ${esc(`${leg.departTime || ''} ${leg.departCode || ''} → ${leg.arriveTime || ''} ${leg.arriveCode || ''}`)}</div>`;
  });
  if (flights.ref) {
    html += `<div class="pr-notes tabular">Ref: ${esc(flights.ref)}${flights.pin ? ` · PIN: ${esc(flights.pin)}` : ''}</div>`;
  }
  html += '</div>';

  html +=
    `<div class="pr-card pr-cat-hotel"><strong>${esc(b(hotel.name))}</strong> (${esc(b(hotel.status))})` +
      (hotel.nativeAddress ? `<div class="pr-native">${esc(hotel.nativeAddress)}</div>` : '') +
      (hotel.nativeName ? `<div class="pr-notes">${esc(hotel.nativeName)}</div>` : '') +
      (hotel.roomType ? `<div class="pr-notes">${esc(b(hotel.roomType))}${SHOW_BUDGET ? ` · ${esc(`${homeSym(trip)} ${fmtNumber(Math.round(hotel.paidHome || 0))}`)}` : ''}</div>` : '') +
    '</div>';
  html += '</div>';

  passes.forEach((ps) => {
    html +=
      '<div class="pr-card pr-card-tinted">' +
        `<strong>${esc(b(ps.name))}</strong> ` +
        `<span class="pr-badge ${ps.statusType === 'paid' ? 'pr-badge-success' : 'pr-badge-warn'}">${esc(b(ps.status))}</span>` +
        (ps.ref ? `<span class="pr-badge">Ref: ${esc(ps.ref)}</span>` : '') +
        `<div class="pr-notes">${esc(u('activateLabel'))}: <strong>${esc(b(ps.activationWindow))}</strong>` +
          (ps.expiryWindow ? ` · ${esc(u('validUntilLabel'))}: <strong>${esc(b(ps.expiryWindow))}</strong>` : '') +
        '</div>' +
        (ps.valueSummary ? `<div class="pr-notes">${esc(b(ps.valueSummary))}</div>` : '') +
        (ps.notes ? `<div class="pr-notes">${esc(b(ps.notes))}</div>` : '') +
      '</div>';
  });

  // Section 2: Day-by-Day Timetable
  html += `<div class="pr-section-title">${esc(u('printSectionDays'))}</div>`;

  const allDays = trip.days || [];
  allDays.forEach((day, dayIndex) => {
    html += '<div class="pr-day-block">';
    const bannerHtml =
      '<div class="pr-day-banner">' +
        `<h2>${esc(`${u('dayPrefix')}${day.dayNumber}${u('daySuffix')} · ${b(day.dateLabel)} — ${b(day.zone)}`)}</h2>` +
        `<p>${esc(b(day.theme))}${day.passBadge ? ` · [${esc(b(day.passBadge))}]` : ''}</p>` +
      '</div>';

    const stops = day.stops || [];
    const startAnchor = resolveDayAnchor(trip, day, dayIndex, allDays.length, 'start');
    const endAnchor = resolveDayAnchor(trip, day, dayIndex, allDays.length, 'end');
    const showStartAnchor = Boolean(startAnchor && !startAnchor.redundantWithAdjacent);
    const showEndAnchor = Boolean(endAnchor && !endAnchor.redundantWithAdjacent);

    const renderPrintTransit = (fromEp, toEp, tc) => {
      if (!tc) return '';
      const tClock = getTransitClockLabel(fromEp, toEp, tc, L);
      const segText = formatTransitSegmentsSummary(tc, L);
      const bodyText = segText || b(tc.text);
      const modeBadge = isMetroMode(tc.mode)
        ? '🚇'
        : tc.mode === 'train'
          ? '🚆'
          : tc.mode === 'bus'
            ? '🚌'
            : tc.mode === 'walk'
              ? '🚶'
              : tc.mode === 'taxi' || tc.mode === 'car'
                ? '🚕'
                : tc.mode === 'ferry'
                  ? '⛴️'
                  : '➜';
      const stSummary = formatTransitStationsSummary(tc, L);
      const fareText = formatTransitFare(trip, tc, L);
      const extraText = tc.extraNotes ? b(tc.extraNotes) : '';
      const schedDepText = getTransitScheduledDepartures(tc, L);
      const nextBusText = getTransitNextBusBackup(tc, L);
      const serviceMeta = [];
      if (fareText) serviceMeta.push(`${u('transitFareShort')}: ${fareText}`);
      if (tc.frequency && b(tc.frequency)) serviceMeta.push(`${u('transitFreqShort')}: ${b(tc.frequency)}`);
      if (tc.firstLastService) serviceMeta.push(`${u('transitFirstLastShort')}: ${tc.firstLastService}`);

      // Rich vehicle segment details (lineColor dot/pill, stopCount, prevStation, transferType/transferNote)
      let richSegsPrintHtml = '';
      if (Array.isArray(tc.segments) && tc.segments.length) {
        const hasRich = tc.segments.some(
          (s) => s && (s.lineColor || s.stopCount || s.prevStation || s.transferType || s.transferNote)
        );
        if (hasRich) {
          const parts = [];
          let prevVeh = null;
          tc.segments.forEach((seg) => {
            if (!seg || typeof seg !== 'object') return;
            if (!isVehicleTransitMode(seg.mode)) return;
            if (prevVeh) {
              const tr = resolveTransferBetweenVehicles(prevVeh, seg, L);
              if (tr && tr.text) {
                parts.push(`<span class="pr-transfer-badge">⇄ ${esc(tr.text)}</span>`);
              }
            }
            const lbl = getTransitSegmentLabel(seg, L);
            const col = seg.lineColor || '';
            const ink = col ? getContrastTextColor(col) : '';
            const stopsTxt = seg.stopCount ? u('segStopCountBadge', { n: seg.stopCount }) : '';
            const prevTxt = seg.prevStation ? u('segPrevStationBadge', { name: formatPrevStationName(seg.prevStation, L) }) : '';
            const pill = col
              ? `<span class="pr-line-pill" style="background:${esc(col)};color:${esc(ink)}">${esc(lbl)}</span>`
              : `<strong>${esc(lbl)}</strong>`;
            const extraBits = [stopsTxt, prevTxt].filter(Boolean).join(' · ');
            parts.push(`${pill}${extraBits ? ` <span class="pr-transit-service">(${esc(extraBits)})</span>` : ''}`);
            prevVeh = seg;
          });
          if (parts.length) {
            richSegsPrintHtml = `<div class="pr-transit-rich">${parts.join(' ')}</div>`;
          }
        }
      }

      const fixedSlotHtml = (schedDepText || nextBusText)
        ? '<div class="pr-transit-fixed">' +
            (schedDepText ? `<strong>${esc(u('transitScheduledDepShort'))}:</strong> ${esc(schedDepText)}` : '') +
            (schedDepText && nextBusText ? ' · ' : '') +
            (nextBusText ? `<strong>${esc(u('transitNextBusShort'))}:</strong> ${esc(nextBusText)}` : '') +
          '</div>'
        : '';

      const hasPlans = Array.isArray(tc.plans) && tc.plans.length > 1;
      const activePlanIdx = hasPlans ? Math.max(0, Math.min(tc.plans.length - 1, Number(tc.activePlanIndex || 0))) : 0;
      const activePlanTag = hasPlans ? `[${u('transitPlanTab', { letter: getTransitPlanLetter(activePlanIdx) })}] ` : '';
      const altPlansStr = hasPlans
        ? tc.plans
            .map((pl, idx) => {
              if (idx === activePlanIdx || !pl) return '';
              const letter = getTransitPlanLetter(idx);
              const lbl = pl.label ? b(pl.label) : '';
              const desc = formatTransitSegmentsSummary(pl, L) || b(pl.text);
              const durM = parseTransitDurationMins(pl);
              const durS = pl.duration ? b(pl.duration) : (durM > 0 ? formatDurationMins(durM, L) : '');
              const fS = formatTransitFare(trip, pl, L);
              const depS = getTransitScheduledDepartures(pl, L);
              const bits = [lbl || desc, durS, fS, depS].filter(Boolean).join(' · ');
              return `${u('transitPlanTab', { letter })}: ${bits}`;
            })
            .filter(Boolean)
            .join(' / ')
        : '';

      return (
        `<div class="pr-transit">${modeBadge} ${activePlanTag}${tClock ? `<strong>${esc(tClock)}</strong> · ` : ''}${esc(bodyText)}` +
        (segText && b(tc.text) && b(tc.text) !== segText ? ` (${esc(b(tc.text))})` : '') +
        (tc.duration ? ` · ${esc(b(tc.duration))}` : '') +
        (serviceMeta.length ? ` <span class="pr-transit-service">[${esc(serviceMeta.join(' · '))}]</span>` : '') +
        (stSummary ? ` <span class="pr-transit-stations">[${esc(u('printStationsLabel'))} ${esc(stSummary)}]</span>` : '') +
        (extraText ? ` <span class="pr-transit-service">· ${esc(extraText)}</span>` : '') +
        richSegsPrintHtml +
        fixedSlotHtml +
        (altPlansStr ? `<div class="pr-transit-service" style="margin-top:2px">${esc(u('transitPlanPrintAlts'))}: ${esc(altPlansStr)}</div>` : '') +
        '</div>'
      );
    };

    let startAnchorHtml = '';
    if (showStartAnchor) {
      const firstStop = stops[0] || null;
      const startTc = firstStop ? (day.transitConnectors || []).find((x) => x.fromId === START_ANCHOR_ID && x.toId === firstStop.id) : null;
      const leaveClock = typeof startAnchor.timeMin === 'number'
        ? minutesToClock(startAnchor.timeMin)
        : (firstStop && typeof firstStop.startMin === 'number'
            ? `${u('anchorEstLeave')} ${minutesToClock(Math.max(0, firstStop.startMin - parseTransitDurationMins(startTc)))}`
            : '');
      startAnchorHtml =
        `<div class="pr-anchor"><strong>${esc(u('printStartAnchor'))}</strong> ${esc(b(startAnchor.title))}${leaveClock ? ` <span class="pr-badge tabular">${esc(leaveClock)}</span>` : ''}</div>` +
        (firstStop ? renderPrintTransit(startAnchor, firstStop, startTc) : '');
    }

    if (!stops.length) html += bannerHtml + startAnchorHtml;

    stops.forEach((stop, idx) => {
      const cat = stop.category || 'activity';
      let cls = `pr-card pr-cat-${cat}`;
      if (stop.kind === 'optional') cls += ' pr-card-optional';
      if (cat === 'restaurant') cls += ' pr-card-restaurant';

      const clock = getStopClockRange(stop);
      const dur = getStopDurationChip(stop, L);
      const priceStr = stop.costNote ? b(stop.costNote) : formatStopPriceBadge(trip, stop);
      const coverSrc = resolveCoverImageSrc(stop, coverDataMap);
      const whenText = b(stop.bookingWhen || stop.hktWindow);
      const feeText = stop.feeType === 'free' ? u('feeFree') : u('feePaid');
      const bookableText = stop.bookable === 'yes' ? u('bookableYes') : u('bookableNo');
      const payText = printPayMethodText(L, stop.paymentMethod);
      const links = Array.isArray(stop.links) ? stop.links : [];

      const stopInnerHtml =
        '<div class="pr-stop-body">' +
          '<div class="pr-stop-top">' +
            '<div class="pr-stop-title">' +
              (clock ? `<span class="pr-badge pr-badge-primary tabular">${esc(clock)}</span>` : '') +
              `<span class="pr-badge pr-badge-cat-${esc(cat)}">${esc(categoryLabel(L, cat))}</span>` +
              esc(b(stop.title)) +
              (b2(stop.title) ? ` <span style="font-weight:500;color:#475569">(${esc(b2(stop.title))})</span>` : '') +
            '</div>' +
            `<span class="tabular" style="font-size:8.5pt;font-weight:700;white-space:nowrap">${esc(priceStr)}</span>` +
          '</div>' +
          (stop.nativeName ? `<div class="pr-native">${esc(stop.nativeName)}${stop.nativeAddress ? ` · ${esc(stop.nativeAddress)}` : ''}</div>` : '') +
          '<div class="pr-badge-strip">' +
            (stop.bookingFlag ? `<span class="pr-badge ${stop.costStatus === 'paid' || stop.costStatus === 'pass_covered' ? 'pr-badge-success' : 'pr-badge-warn'}">${esc(b(stop.bookingFlag))}</span>` : '') +
            `<span class="pr-badge">${esc(feeText)} · ${esc(bookableText)}</span>` +
            `<span class="pr-badge${stop.paymentMethod === 'cash_only' ? ' pr-badge-warn' : ''}">${esc(payText)}</span>` +
            (dur ? `<span class="pr-badge">${esc(dur)}</span>` : '') +
            (stop.bookingRef ? `<span class="pr-badge tabular">Ref: ${esc(stop.bookingRef)}</span>` : '') +
          '</div>' +
          (stop.advisory ? `<div class="pr-notes" style="color:#9A3412;font-weight:700">⚠ ${esc(b(stop.advisory))}</div>` : '') +
          (stop.hours && b(stop.hours) ? `<div class="pr-notes"><strong>${esc(u('hoursLabel'))}</strong> ${esc(b(stop.hours))}</div>` : '') +
          (whenText ? `<div class="pr-notes"><strong>${esc(u('bookingWhenLabel'))}:</strong> ${esc(whenText)}${stop.passLabel ? ` · ${esc(b(stop.passLabel))}` : ''}</div>` : '') +
          (stop.costNote && b(stop.costNote) ? `<div class="pr-notes"><strong>${esc(u('costPlanLabel'))}:</strong> ${esc(b(stop.costNote))}</div>` : '') +
          (stop.notes && b(stop.notes) ? `<div class="pr-notes">${esc(b(stop.notes))}</div>` : '') +
          (stop.userNotes ? `<div class="pr-notes pr-extra-note"><strong>${esc(u('extraNotesLabel'))}:</strong> ${esc(stop.userNotes)}</div>` : '') +
          (links.length
            ? `<div class="pr-notes"><strong>${esc(u('printSavedLinksLabel'))}</strong> ${links.map((lk) => `${esc(lk.label)} (${esc(lk.url)})`).join(' · ')}</div>`
            : '') +
          (stop.backupOption && b(stop.backupOption) ? `<div class="pr-notes"><strong>${esc(u('backupLabel'))}</strong> ${esc(b(stop.backupOption))}</div>` : '') +
        '</div>';

      const stopHtml =
        `<div class="${cls}">` +
          (coverSrc
            ? `<div class="pr-stop-with-photo"><img class="pr-cover-thumb" src="${esc(coverSrc)}" alt="">${stopInnerHtml}</div>`
            : stopInnerHtml) +
        '</div>';

      if (idx === 0) {
        html += `<div class="pr-keep-first">${bannerHtml}${startAnchorHtml}${stopHtml}</div>`;
      } else {
        html += stopHtml;
      }

      if (idx < stops.length - 1) {
        const nextStop = stops[idx + 1];
        const tc = (day.transitConnectors || []).find((x) => x.fromId === stop.id && x.toId === nextStop.id);
        html += renderPrintTransit(stop, nextStop, tc);
      }
    });

    if (showEndAnchor) {
      const lastStop = stops.length ? stops[stops.length - 1] : null;
      const endTc = lastStop ? (day.transitConnectors || []).find((x) => x.fromId === lastStop.id && x.toId === END_ANCHOR_ID) : null;
      const retClock = typeof endAnchor.timeMin === 'number'
        ? minutesToClock(endAnchor.timeMin)
        : (lastStop && typeof lastStop.endMin === 'number'
            ? `${u('anchorEstReturn')} ${minutesToClock(Math.min(1439, lastStop.endMin + parseTransitDurationMins(endTc)))}`
            : '');
      if (lastStop) html += renderPrintTransit(lastStop, endAnchor, endTc);
      html += `<div class="pr-anchor"><strong>${esc(u('printEndAnchor'))}</strong> ${esc(b(endAnchor.title))}${retClock ? ` <span class="pr-badge tabular">${esc(retClock)}</span>` : ''}</div>`;
    }

    if (day.fallback) {
      html +=
        `<div class="pr-fallback"><strong>☂ ${esc(u('fallbackTitle'))}:</strong> ${esc(b(day.fallback.risk))}` +
          (day.fallback.swaps || [])
            .map(
              (sw) =>
                `<div style="margin-top:3px">• <strong>${esc(b(sw.name))}</strong>${sw.nativeName ? ` (${esc(sw.nativeName)})` : ''} — ${esc(b(sw.note))}${sw.cost ? ` [${esc(b(sw.cost))}]` : ''}</div>`
            )
            .join('') +
        '</div>';
    }
    html += '</div>';
  });

  // Section 3: Unassigned Directory Places
  if ((trip.unassignedPlaces || []).length) {
    html += `<div class="pr-section-title pr-page-break">${esc(u('printSectionDirectory'))}</div>`;
    html += `<table class="pr-table"><thead><tr><th style="width:14%">${esc(u('printColCat'))}</th><th style="width:26%">${esc(u('printColItem'))}</th><th style="width:22%">${esc(u('printColNative'))}</th><th>${esc(u('details'))}</th></tr></thead><tbody>`;
    trip.unassignedPlaces.forEach((sp) => {
      html +=
        '<tr>' +
          `<td>${esc(categoryLabel(L, sp.category || 'activity'))}</td>` +
          `<td><strong>${esc(b(sp.title))}</strong><br><span style="color:#475569">${esc(b(sp.subtitle || ''))}</span></td>` +
          `<td><strong>${esc(sp.nativeName || '')}</strong>${sp.nativeAddress ? `<br>${esc(sp.nativeAddress)}` : ''}</td>` +
          `<td>${esc(b(sp.notes || ''))}${sp.userNotes ? `<br><strong>${esc(u('extraNotesLabel'))}:</strong> ${esc(sp.userNotes)}` : ''}</td>` +
        '</tr>';
    });
    html += '</tbody></table>';
  }

  // Section 4: Checklist & Budget
  if ((trip.checklist || []).length) {
    html += `<div class="pr-section-title">${esc(u('printSectionChecklist'))}</div>`;
    html += `<table class="pr-table"><thead><tr><th style="width:18%">${esc(u('printColStatus'))}</th><th style="width:32%">${esc(u('printColItem'))}</th><th>${esc(u('details'))}</th></tr></thead><tbody>`;
    trip.checklist.forEach((c) => {
      html +=
        '<tr>' +
          `<td>${c.done ? '☑ ' : '☐ '}<span class="pr-badge ${c.priority === 'urgent' ? 'pr-badge-danger' : 'pr-badge-warn'}">${esc(b(c.badge))}</span></td>` +
          `<td><strong>${esc(b(c.title))}</strong>${c.deadline ? `<br><span style="color:#475569">${esc(b(c.deadline))}</span>` : ''}</td>` +
          `<td>${esc(b(c.note || ''))}</td>` +
        '</tr>';
    });
    html += '</tbody></table>';
  }

  if (SHOW_BUDGET) {
  html += `<table class="pr-table"><thead><tr><th>${esc(u('printColItem'))}</th><th style="width:16%">${esc(u('printColStatus'))}</th><th style="width:24%">${esc(u('printColOrig'))}</th><th style="width:18%">${esc(u('printColHome'))}</th></tr></thead><tbody>`;
  fixedItems.forEach((fi) => {
    const pHome = fi.plannedLocal != null ? localToHome(trip, fi.plannedLocal) : Number(fi.plannedHome || 0);
    html += `<tr><td>${esc(b(fi.label))}</td><td>${esc(b(fi.status))}</td><td class="tabular">${esc(b(fi.originalLabel || ''))}</td><td class="tabular"><strong>${esc(`${homeSym(trip)} ${fmtNumber(Math.round(pHome))}`)}</strong></td></tr>`;
  });
  (trip.days || []).forEach((d) => {
    (d.stops || []).forEach((s) => {
      if (s.status === 'skipped' || s.includeInTripBudget === false) return;
      const pHome = getStopPlannedHome(trip, s);
      if (pHome <= 0) return;
      const stLbl = (I18N[L] && I18N[L].costStatusLabels && I18N[L].costStatusLabels[s.costStatus]) || s.costStatus;
      const origLbl = s.plannedCostLocal ? `${fmtNumber(Math.round(s.plannedCostLocal))} ${localCur(trip)}` : `${homeSym(trip)} ${fmtNumber(Math.round(pHome))}`;
      html += `<tr><td>${esc(`${u('dayPrefix')}${d.dayNumber}${u('daySuffix')} · ${b(s.title)}`)}</td><td>${esc(stLbl)}</td><td class="tabular">${esc(origLbl)}</td><td class="tabular"><strong>${esc(`${homeSym(trip)} ${fmtNumber(Math.round(pHome))}`)}</strong></td></tr>`;
    });
  });
  html += `<tr><td colspan="3"><strong>${esc(`${u('plannedCore')} / ${u('paidActual')} / ${u('remaining')}`)}</strong></td><td class="tabular"><strong>${esc(`${homeSym(trip)} ${fmtNumber(Math.round(budget.plannedHome))}`)}</strong><br><span style="color:#065F46">${esc(`${u('paidActual')}: ${homeSym(trip)} ${fmtNumber(Math.round(budget.paidHome))}`)}</span><br><span style="color:#475569">${esc(`${u('remaining')}: ${homeSym(trip)} ${fmtNumber(Math.round(budget.remainingHome))}`)}</span></td></tr>`;
  html += '</tbody></table>';
  }

  // Section 5: Seasonal Weather
  html += `<div class="pr-section-title">${esc(u('printSectionWeather'))}</div>`;
  html +=
    '<div class="pr-card">' +
      `<div><strong>${esc(w.seasonalTempHighC)}° / ${esc(w.seasonalTempLowC)}°C</strong> · ${esc(u('daylightLabel'))}: ${esc(w.sunrise)} / ${esc(w.sunset)}</div>` +
      `<div class="pr-notes">${esc(b(w.summary))}</div>` +
      (w.packingCues && w.packingCues.length
        ? `<ul class="pr-notes" style="margin:5px 0 0;padding-left:16px">${w.packingCues.map((c) => `<li>${esc(b(c))}</li>`).join('')}</ul>`
        : '') +
    '</div>';

  // Section 6: Phrasebook
  if ((trip.phrasebook || []).length) {
    html += `<div class="pr-section-title">${esc(u('printSectionPhrases'))}</div>`;
    html += `<table class="pr-table"><thead><tr><th style="width:16%">${esc(u('printColCat'))}</th><th style="width:30%">${esc(u('printColNative'))}</th><th style="width:24%">${esc(u('printColPron'))}</th><th>${esc(u('printColMeaning'))}</th></tr></thead><tbody>`;
    trip.phrasebook.forEach((p) => {
      html += `<tr><td>${esc(b(p.categoryLabel))}</td><td><strong>${esc(p.native)}</strong></td><td>${esc(p.pronunciation)}</td><td>${esc(p.zhHant)} / ${esc(p.en)}</td></tr>`;
    });
    html += '</tbody></table>';
  }

  root.innerHTML = html;
}
