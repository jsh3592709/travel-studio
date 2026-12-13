// ============================================================================
// Travel Studio v3 — Schedule Conflict Detection Engine
// Checks closed weekdays, nth weekdays, closed dates, holiday notices,
// fixed-date bookings, and explicit clock-time overlaps.
// ============================================================================

import { bi, I18N, ui } from './i18n.js';
import { getStopClockRange } from './format.js';

export function getDateInfo(dateIso) {
  if (!dateIso) return { weekday: -1, nth: 0 };
  const parts = dateIso.split('-').map(Number);
  const d = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2]));
  return {
    weekday: d.getUTCDay(),
    nth: Math.floor((parts[2] - 1) / 7) + 1
  };
}

export function checkStopOnDay(stop, day, lang) {
  const issues = [];
  if (!stop || !stop.rules || stop.status === 'skipped') return issues;
  const r = stop.rules;
  const dInfo = getDateInfo(day.dateIso);
  const dateLabel = bi(day.dateLabel, lang);
  const title = bi(stop.title, lang);

  if (Array.isArray(r.closedDaysOfWeek) && r.closedDaysOfWeek.includes(dInfo.weekday)) {
    const wdNames = (I18N[lang] || I18N['zh-Hant']).weekdays;
    issues.push({
      type: 'closed',
      severity: 'danger',
      stopId: stop.id,
      message: ui(lang, 'conflictClosedWeekday', {
        title,
        dayName: wdNames[dInfo.weekday],
        dateLabel
      })
    });
  }

  if (Array.isArray(r.closedNthWeekdays)) {
    r.closedNthWeekdays.forEach((rule) => {
      if (rule.weekday === dInfo.weekday && Array.isArray(rule.nth) && rule.nth.includes(dInfo.nth)) {
        issues.push({
          type: 'closed',
          severity: 'danger',
          stopId: stop.id,
          message: ui(lang, 'conflictClosedNth', {
            title,
            reason: bi(rule.reason, lang),
            dateLabel
          })
        });
      }
    });
  }

  if (Array.isArray(r.closedDates) && r.closedDates.includes(day.dateIso)) {
    issues.push({
      type: 'closed',
      severity: 'danger',
      stopId: stop.id,
      message: ui(lang, 'conflictClosedDate', { title, dateLabel })
    });
  }

  if (r.fixedDateIso && r.fixedDateIso !== day.dateIso) {
    issues.push({
      type: 'fixed',
      severity: 'danger',
      stopId: stop.id,
      preferredDateIso: r.fixedDateIso,
      message: ui(lang, 'conflictFixedDate', {
        title,
        fixedDate: r.fixedDateIso,
        fixedSlot: r.fixedSlotLabel || getStopClockRange(stop) || '',
        dateLabel
      })
    });
  }

  if (r.fixedSlotLabel) {
    const currentSlot = getStopClockRange(stop);
    const norm = (s) => String(s || '').replace(/\s+/g, '').replace(/-/g, '–');
    if (currentSlot && norm(currentSlot) !== norm(r.fixedSlotLabel)) {
      issues.push({
        type: 'fixed_slot',
        severity: 'warning',
        stopId: stop.id,
        message: ui(lang, 'conflictFixedSlotChanged', {
          title,
          fixedSlot: r.fixedSlotLabel,
          currentSlot
        })
      });
    }
  }

  if (Array.isArray(r.holidayVerifyDates) && r.holidayVerifyDates.includes(day.dateIso)) {
    issues.push({
      type: 'holiday',
      severity: 'warning',
      stopId: stop.id,
      message: ui(lang, 'conflictHolidayVerify', { title, dateLabel })
    });
  }

  return issues;
}

export function detectDayConflicts(day, lang) {
  const conflicts = [];
  const conflictStopIds = {};

  (day.stops || []).forEach((stop) => {
    const stopIssues = checkStopOnDay(stop, day, lang);
    stopIssues.forEach((iss) => {
      if (iss.severity === 'danger' || iss.type === 'fixed_slot') {
        conflicts.push(iss);
        conflictStopIds[stop.id] = true;
      }
    });
  });

  // Explicit time overlaps among active (non-skipped) stops
  const timed = (day.stops || []).filter(
    (s) => s.status !== 'skipped' && typeof s.startMin === 'number' && typeof s.endMin === 'number' && s.endMin > s.startMin
  );
  for (let i = 0; i < timed.length; i++) {
    for (let j = i + 1; j < timed.length; j++) {
      const a = timed[i];
      const b = timed[j];
      if (a.startMin < b.endMin && b.startMin < a.endMin) {
        conflicts.push({
          type: 'overlap',
          severity: 'danger',
          stopId: b.id,
          message: ui(lang, 'conflictOverlap', {
            a: bi(a.title, lang),
            slotA: getStopClockRange(a),
            b: bi(b.title, lang),
            slotB: getStopClockRange(b)
          })
        });
        conflictStopIds[a.id] = true;
        conflictStopIds[b.id] = true;
      }
    }
  }

  return { conflicts, conflictStopIds };
}

export function findSafeDayForStop(trip, stop, currentDayId, lang) {
  if (stop && stop.rules && stop.rules.fixedDateIso) {
    const fixedMatch = (trip.days || []).find((d) => d.dateIso === stop.rules.fixedDateIso);
    if (fixedMatch && fixedMatch.id !== currentDayId) return fixedMatch;
  }
  for (const d of trip.days || []) {
    if (d.id === currentDayId) continue;
    const issues = checkStopOnDay(stop, d, lang).filter((x) => x.severity === 'danger');
    if (issues.length === 0) return d;
  }
  return null;
}
