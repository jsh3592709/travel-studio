// ============================================================================
// Travel Studio v3 — Currency, Budget, Clock Time & Utility Formatters
// ============================================================================

export function homeCur(trip) {
  return (trip && trip.home && trip.home.currency) || 'HKD';
}

export function homeSym(trip) {
  return (trip && trip.home && trip.home.symbol) || 'HK$';
}

export function localCur(trip) {
  return (trip && trip.destination && trip.destination.currency) || 'KRW';
}

export function fmtNumber(n, decimals = 0) {
  let num = Number(n || 0);
  if (!Number.isFinite(num)) num = 0;
  return num.toLocaleString('en-US', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals
  });
}

export function localToHome(trip, localAmount) {
  const rate = Number((trip && trip.fxRate) || 1);
  return rate > 0 ? Number(localAmount || 0) / rate : 0;
}

export function homeToLocal(trip, homeAmount) {
  return Number(homeAmount || 0) * Number((trip && trip.fxRate) || 1);
}

export function formatMoneyFromHome(trip, homeVal, forceCurrency) {
  const mode = forceCurrency || (trip && trip.displayCurrency) || 'home';
  const h = Number(homeVal || 0);
  if (mode === 'local') {
    return `${fmtNumber(Math.round(homeToLocal(trip, h)))} ${localCur(trip)}`;
  }
  return `${homeSym(trip)} ${fmtNumber(Math.round(h))}`;
}

export function getStopPlannedHome(trip, stop) {
  if (stop.plannedCostHome != null && (stop.plannedCostLocal == null || Number(stop.plannedCostLocal) === 0)) {
    return Number(stop.plannedCostHome);
  }
  if (stop.plannedCostLocal != null && Number(stop.plannedCostLocal) > 0) {
    return localToHome(trip, stop.plannedCostLocal);
  }
  return Number(stop.plannedCostHome || 0);
}

export function getStopActualHome(trip, stop) {
  if (stop.actualCostLocal != null && stop.actualCostLocal !== '') {
    return localToHome(trip, stop.actualCostLocal);
  }
  if (stop.actualCostHome != null && stop.actualCostHome !== '') {
    return Number(stop.actualCostHome);
  }
  return stop.costStatus === 'paid' ? getStopPlannedHome(trip, stop) : 0;
}

export function formatStopPriceBadge(trip, stop) {
  const hasActual = stop.actualCostLocal != null && stop.actualCostLocal !== '';
  const localAmt = hasActual ? Number(stop.actualCostLocal) : Number(stop.plannedCostLocal || 0);
  const homeAmt = hasActual ? localToHome(trip, localAmt) : getStopPlannedHome(trip, stop);

  if (stop.costStatus === 'pass_covered' && localAmt === 0 && homeAmt === 0) {
    return (trip.displayCurrency === 'local' ? `0 ${localCur(trip)}` : `${homeSym(trip)} 0`) + ' (Pass)';
  }
  if (localAmt === 0 && homeAmt === 0) {
    return trip.displayCurrency === 'local' ? `0 ${localCur(trip)}` : `${homeSym(trip)} 0`;
  }
  if (trip.displayCurrency === 'local') {
    return `${fmtNumber(Math.round(localAmt || homeToLocal(trip, homeAmt)))} ${localCur(trip)}`;
  }
  return `${homeSym(trip)} ${fmtNumber(Math.round(homeAmt))}`;
}

// Budget display switched off for this family deployment (set true to bring it back)
export const SHOW_BUDGET = false;

export function computeBudgetSummary(trip) {
  const fixedItems = (trip && trip.budget && trip.budget.fixedItems) || [];
  let plannedHome = 0;
  let paidHome = 0;

  fixedItems.forEach((it) => {
    const p = it.plannedLocal != null ? localToHome(trip, it.plannedLocal) : Number(it.plannedHome || 0);
    const a = it.actualLocal != null ? localToHome(trip, it.actualLocal) : Number(it.actualHome || 0);
    plannedHome += p;
    paidHome += a;
  });

  (trip.days || []).forEach((day) => {
    (day.stops || []).forEach((stop) => {
      if (stop.status === 'skipped' || stop.includeInTripBudget === false) return;
      plannedHome += getStopPlannedHome(trip, stop);
      if (stop.status === 'done' || stop.costStatus === 'paid' || (stop.actualCostLocal != null && stop.actualCostLocal !== '')) {
        paidHome += getStopActualHome(trip, stop);
      }
    });
  });

  const remainingHome = Math.max(0, plannedHome - paidHome);
  const pct = plannedHome > 0 ? Math.min(100, Math.round((paidHome / plannedHome) * 100)) : 0;
  return { plannedHome, paidHome, remainingHome, pct };
}

export function computeDayBudget(trip, day) {
  let plannedHome = 0;
  let actualHome = 0;
  (day.stops || []).forEach((s) => {
    if (s.status === 'skipped') return;
    plannedHome += getStopPlannedHome(trip, s);
    if (s.status === 'done' || s.costStatus === 'paid' || (s.actualCostLocal != null && s.actualCostLocal !== '')) {
      actualHome += getStopActualHome(trip, s);
    }
  });
  return {
    plannedHome,
    actualHome,
    pct: plannedHome > 0 ? Math.min(100, Math.round((actualHome / plannedHome) * 100)) : 0
  };
}

// --- Clock & Duration Helpers ---
export function minutesToClock(mins) {
  if (typeof mins !== 'number' || !Number.isFinite(mins)) return '';
  const wrapped = ((Math.round(mins) % 1440) + 1440) % 1440;
  const h = String(Math.floor(wrapped / 60)).padStart(2, '0');
  const m = String(wrapped % 60).padStart(2, '0');
  return `${h}:${m}`;
}

export function clockToMinutes(hhmm) {
  if (!hhmm || typeof hhmm !== 'string') return null;
  const m = hhmm.trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h < 0 || h > 23 || min < 0 || min > 59) return null;
  return h * 60 + min;
}

export function formatDurationMins(mins, lang = 'en') {
  if (typeof mins !== 'number' || mins <= 0) return '';
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  if (lang === 'zh-Hant') {
    if (h > 0 && m > 0) return `${h}小時${m}分`;
    if (h > 0) return `${h}小時`;
    return `${m}分鐘`;
  }
  if (h > 0 && m > 0) return `${h}h ${String(m).padStart(2, '0')}m`;
  if (h > 0) return `${h}h 00m`;
  return `${m}m`;
}

export function getStopClockRange(stop) {
  if (typeof stop.startMin === 'number' && typeof stop.endMin === 'number') {
    return `${minutesToClock(stop.startMin)}–${minutesToClock(stop.endMin)}`;
  }
  return stop.timeSlot || '';
}

export function getStopDurationChip(stop, lang) {
  if (typeof stop.startMin === 'number' && typeof stop.endMin === 'number' && stop.endMin > stop.startMin) {
    return formatDurationMins(stop.endMin - stop.startMin, lang);
  }
  if (stop.duration) {
    return typeof stop.duration === 'string' ? stop.duration : (stop.duration[lang] || stop.duration['zh-Hant'] || stop.duration.en || '');
  }
  return '';
}

export function parseDurationTextToMins(rawDuration) {
  if (rawDuration == null) return 0;
  const txt =
    typeof rawDuration === 'string'
      ? rawDuration
      : (rawDuration.en || rawDuration['zh-Hant'] || '');
  if (!txt) return 0;

  // Use primary mode segment before '/' alternatives (e.g. "~38 min subway / ~20 min taxi")
  const primary = String(txt).split('/')[0];
  // Support additive legs like "20 min walk + 10 min ride"
  const parts = primary.split('+');
  let total = 0;

  for (const part of parts) {
    let partMins = 0;
    const hrRegex = /(\d+(?:\.\d+)?)\s*(?:[–-]\s*(\d+(?:\.\d+)?))?\s*(?:hours?|hrs?|h\b|小時)/gi;
    let m;
    while ((m = hrRegex.exec(part)) !== null) {
      const val = m[2] ? Number(m[2]) : Number(m[1]);
      if (Number.isFinite(val)) partMins += Math.round(val * 60);
    }
    const minRegex = /(\d+)\s*(?:[–-]\s*(\d+))?\s*(?:minutes?|mins?|m\b|分鐘|分)/gi;
    while ((m = minRegex.exec(part)) !== null) {
      const val = m[2] ? Number(m[2]) : Number(m[1]);
      if (Number.isFinite(val)) partMins += val;
    }
    total += partMins;
  }
  return total;
}

export function parseTransitDurationMins(tc) {
  if (!tc) return 0;
  if (typeof tc.durationMin === 'number' && Number.isFinite(tc.durationMin) && tc.durationMin > 0) {
    return Math.round(tc.durationMin);
  }
  if (Array.isArray(tc.segments) && tc.segments.length) {
    const segSum = tc.segments.reduce((acc, s) => acc + (Number(s && s.durationMin) > 0 ? Math.round(Number(s.durationMin)) : 0), 0);
    if (segSum > 0) return segSum;
  }
  if (typeof tc.startMin === 'number' && typeof tc.endMin === 'number' && tc.endMin > tc.startMin) {
    return tc.endMin - tc.startMin;
  }
  return parseDurationTextToMins(tc.duration);
}

export function isMetroMode(mode) {
  const m = String(mode || '').toLowerCase();
  return m === 'metro' || m === 'subway';
}

function resolveBiStr(val, lang = 'zh-Hant') {
  if (val == null) return '';
  if (typeof val === 'string') return val.trim();
  if (typeof val === 'object') {
    const l = lang === 'en' ? 'en' : 'zh-Hant';
    return String(val[l] || val['zh-Hant'] || val.en || '').trim();
  }
  return '';
}

export function formatTransitFareAmount(trip, tc, lang = 'zh-Hant') {
  if (!tc) return '';
  const hasAmt = typeof tc.fareLocal === 'number' && Number.isFinite(tc.fareLocal) && tc.fareLocal > 0;
  if (hasAmt) {
    const mode = (trip && trip.displayCurrency) || 'home';
    if (mode === 'local') {
      return `${fmtNumber(Math.round(tc.fareLocal))} ${localCur(trip)}`;
    }
    const hVal = localToHome(trip, tc.fareLocal);
    const decimals = hVal > 0 && hVal < 10 ? 1 : 0;
    return `${homeSym(trip)} ${fmtNumber(decimals ? Number(hVal.toFixed(1)) : Math.round(hVal), decimals)}`;
  }
  // If fareLocal is null/0, check if fareNote starts with an explicit currency price (e.g. "HK$44.0 (...)")
  const note = resolveBiStr(tc.fareNote, lang);
  if (note) {
    const m = note.match(/^(?:HK\$|US\$|¥|￥|₩|NT\$|€|£|S\$)\s*[\d,]+(?:\.\d+)?/i);
    if (m) return m[0].replace(/\s+/g, ' ').trim();
  }
  return '';
}

export function formatTransitFare(trip, tc, lang = 'zh-Hant') {
  if (!tc) return '';
  const hasAmt = typeof tc.fareLocal === 'number' && Number.isFinite(tc.fareLocal) && tc.fareLocal >= 0;
  const note = resolveBiStr(tc.fareNote, lang);
  if (!hasAmt && !note) return '';

  let amtText = '';
  if (hasAmt) {
    const mode = (trip && trip.displayCurrency) || 'home';
    if (mode === 'local') {
      amtText = `${fmtNumber(Math.round(tc.fareLocal))} ${localCur(trip)}`;
    } else {
      const hVal = localToHome(trip, tc.fareLocal);
      const decimals = hVal > 0 && hVal < 10 ? 1 : 0;
      amtText = `${homeSym(trip)} ${fmtNumber(decimals ? Number(hVal.toFixed(1)) : Math.round(hVal), decimals)}`;
    }
  }
  if (amtText && note) return `${amtText} · ${note}`;
  return amtText || note;
}

export function formatFareHomePreview(trip, fareLocalVal) {
  const num = Number(fareLocalVal);
  if (fareLocalVal === '' || fareLocalVal == null || !Number.isFinite(num) || num < 0) return '';
  const hVal = localToHome(trip, num);
  const decimals = hVal > 0 && hVal < 10 ? 1 : 0;
  return `≈ ${homeSym(trip)} ${fmtNumber(decimals ? Number(hVal.toFixed(1)) : Math.round(hVal), decimals)}`;
}

/**
 * Return inline CSS style for non-destructive manual photo cropping.
 * Strictly applied ONLY in Crop mode (never in Fit / Smart Fit mode).
 */
export function buildCropImgStyle(crop, isCropMode) {
  if (!isCropMode || !crop || typeof crop !== 'object') return '';
  const x = Number(crop.x);
  const y = Number(crop.y);
  const zoom = Number(crop.zoom);
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(zoom)) return '';
  const cx = Math.max(0, Math.min(100, x));
  const cy = Math.max(0, Math.min(100, y));
  const cz = Math.max(1, Math.min(2.5, zoom));
  const parts = [`object-position:${cx}% ${cy}%`];
  if (cz > 1.005) {
    parts.push(`transform:scale(${cz.toFixed(2)})`);
    parts.push(`transform-origin:${cx}% ${cy}%`);
  }
  return parts.join(';');
}

const SEG_MODE_SHORT = {
  'zh-Hant': {
    walk: '步行',
    metro: '地鐵',
    subway: '地鐵',
    train: '火車/JR',
    bus: '巴士',
    taxi: '的士',
    car: '駕車',
    ferry: '渡輪',
    other: '交通'
  },
  en: {
    walk: 'Walk',
    metro: 'Metro',
    subway: 'Metro',
    train: 'Train/JR',
    bus: 'Bus',
    taxi: 'Taxi',
    car: 'Drive',
    ferry: 'Ferry',
    other: 'Transit'
  }
};

export const CIRCLED_NUMS = ['①', '②', '③', '④', '⑤', '⑥', '⑦', '⑧'];

export function getCircledNum(oneBasedIdx) {
  const n = Math.max(1, Math.round(Number(oneBasedIdx) || 1));
  return CIRCLED_NUMS[n - 1] || `(${n})`;
}

export function getTransitPlanLetter(index) {
  const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  const i = Math.max(0, Math.round(Number(index) || 0));
  return letters[i] || String(i + 1);
}

export function getTransitModeShortLabel(mode, lang = 'zh-Hant') {
  const dict = SEG_MODE_SHORT[lang] || SEG_MODE_SHORT.en;
  return dict[String(mode || 'bus').toLowerCase()] || dict.bus;
}

export function getTransitSegmentLabel(seg, lang = 'zh-Hant') {
  if (!seg || typeof seg !== 'object') return '';
  if (lang === 'en') {
    return String(seg.labelEn || seg.label || seg.labelZh || '').trim();
  }
  return String(seg.labelZh || seg.label || seg.labelEn || '').trim();
}

export function getTransitSegmentFrequency(seg, lang = 'zh-Hant') {
  if (!seg || typeof seg !== 'object') return '';
  return resolveBiStr(seg.frequency, lang);
}

export function getTransitSegmentTransferNote(seg, lang = 'zh-Hant') {
  if (!seg || typeof seg !== 'object') return '';
  return resolveBiStr(seg.transferNote, lang);
}

export function formatPrevStationName(prevStation, lang = 'zh-Hant') {
  if (!prevStation) return '';
  if (typeof prevStation === 'string') return prevStation.trim();
  return formatStationDisplayName(prevStation, lang);
}

export function getTransferTypeLabel(transferType, lang = 'zh-Hant') {
  if (transferType === 'same-platform') return lang === 'en' ? 'Same-platform transfer' : '同月台轉乘';
  if (transferType === 'different-platform') return lang === 'en' ? 'Different-platform transfer' : '換月台轉乘';
  if (transferType === 'walk-transfer') return lang === 'en' ? 'Walk transfer' : '步行轉乘';
  return '';
}

export function getContrastTextColor(hex) {
  const clean = String(hex || '').replace('#', '').trim();
  if (clean.length !== 6) return '#FFFFFF';
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  if (!Number.isFinite(r) || !Number.isFinite(g) || !Number.isFinite(b)) return '#FFFFFF';
  // Relative luminance check (keep yellow lines like #FFD400 dark-ink readable!)
  const yiq = (r * 299 + g * 587 + b * 114) / 1000;
  return yiq >= 162 ? '#111827' : '#FFFFFF';
}

export function resolveTransferBetweenVehicles(prevSeg, nextSeg, lang = 'zh-Hant') {
  const type = (nextSeg && nextSeg.transferType) || (prevSeg && prevSeg.transferType) || '';
  const note = getTransitSegmentTransferNote(nextSeg, lang) || getTransitSegmentTransferNote(prevSeg, lang) || '';
  if (!type && !note) return null;
  const typeLabel = getTransferTypeLabel(type, lang);
  return {
    type,
    typeLabel,
    note,
    text: [typeLabel, note].filter(Boolean).join(' · ')
  };
}

export function getTransitScheduledDepartures(tc, lang = 'zh-Hant') {
  if (!tc || typeof tc !== 'object') return '';
  return resolveBiStr(tc.scheduledDepartures, lang);
}

export function getTransitNextBusBackup(tc, lang = 'zh-Hant') {
  if (!tc || typeof tc !== 'object') return '';
  return resolveBiStr(tc.nextBusBackup, lang);
}

/**
 * Extract a concise time-slot preview from scheduledDepartures (e.g. "05:50 / 06:20…")
 * for collapsed Details toggles on fixed-schedule buses/trains.
 */
export function getScheduledDepartureHint(tc, lang = 'zh-Hant') {
  const raw = getTransitScheduledDepartures(tc, lang);
  if (!raw) return '';
  const times = raw.match(/\b\d{1,2}:\d{2}\b/g);
  if (times && times.length >= 2) {
    return `${times[0]}/${times[1]}${times.length > 2 ? '…' : ''}`;
  }
  if (times && times.length === 1) return times[0];
  return raw.length > 14 ? `${raw.slice(0, 13)}…` : raw;
}

/**
 * Clean a transit line label when From → To stations are already displayed separately,
 * avoiding repeated "(Station A → Station B)" suffixes.
 */
export function cleanLineLabelWithStations(rawLabel, hasStations = false) {
  const txt = String(rawLabel || '').trim();
  if (!txt || !hasStations) return txt;
  return txt
    .replace(/\s*[（(][^）)]*(?:→|->|↔|往|to\s)[^）)]*[）)]\s*$/i, '')
    .trim() || txt;
}

/**
 * Clean a walk segment label so it doesn't repeat "步行｜步行至..." when prefixed by a Walk badge.
 */
function cleanWalkActionLabel(rawLabel, lang = 'zh-Hant') {
  const txt = String(rawLabel || '').trim();
  if (!txt) return '';
  if (lang === 'en') {
    const stripped = txt.replace(/^walk\s+(?:to\s+)?/i, '');
    if (stripped !== txt && stripped) {
      return /^to\s+/i.test(txt.replace(/^walk\s+/i, '')) ? `To ${stripped}` : stripped;
    }
    return txt;
  }
  if (/^步行[至往到]\s*/.test(txt)) {
    return txt.replace(/^步行[至往到]\s*/, '往');
  }
  if (/^步行\s*[：:｜|·]\s*/.test(txt)) {
    return txt.replace(/^步行\s*[：:｜|·]\s*/, '');
  }
  return txt;
}

/**
 * Shared atomic step slicer used by both the Schedule Transit Card (1. 2. 3. 4.)
 * and Map Step-by-Step Navigation (1a / 1b / 1c / 1d).
 *
 * Returns an ordered array of atomic steps:
 * {
 *   stepIndex, kind ('walk' | 'vehicle' | 'transfer'), mode,
 *   lineColor, actionTitle, routeText, durationMin, durationLabel,
 *   seg, segIndex, prevSeg, transferInfo,
 *   boardingStation, alightingStation
 * }
 */
export function buildTransitAtomicSteps(tc, lang = 'zh-Hant', { fromTitle = '', toTitle = '' } = {}) {
  const fmtShortDur = (mins) => {
    const n = Math.round(Number(mins || 0));
    if (!Number.isFinite(n) || n <= 0) return '';
    return lang === 'zh-Hant' ? `${n}分` : `${n}m`;
  };
  const isVehMode = (m) => {
    const k = String(m || '').toLowerCase();
    return ['metro', 'subway', 'train', 'bus', 'ferry', 'taxi', 'car'].includes(k);
  };

  if (!tc || typeof tc !== 'object') {
    const fallbackRoute = [fromTitle, toTitle].filter(Boolean).join(' → ');
    return [{
      stepIndex: 0,
      kind: 'walk',
      mode: 'walk',
      lineColor: '',
      actionTitle: getTransitModeShortLabel('walk', lang),
      routeText: fallbackRoute,
      durationMin: 0,
      durationLabel: '',
      seg: null,
      segIndex: null,
      prevSeg: null,
      transferInfo: null,
      boardingStation: null,
      alightingStation: null
    }];
  }

  const rawSegs = Array.isArray(tc.segments) ? tc.segments.filter((s) => s && typeof s === 'object') : [];
  const steps = [];

  if (rawSegs.length > 0) {
    let prevVehSeg = null;
    let hadWalkSincePrevVeh = false;

    rawSegs.forEach((seg, segIdx) => {
      const mode = String(seg.mode || tc.mode || 'bus').toLowerCase();
      const isVeh = isVehMode(mode);

      // Insert an atomic transfer step between two consecutive vehicle segments when transfer guidance exists
      if (isVeh && prevVehSeg && !hadWalkSincePrevVeh) {
        const tr = resolveTransferBetweenVehicles(prevVehSeg, seg, lang);
        if (tr && (tr.typeLabel || tr.note)) {
          const prevAlight = prevVehSeg.alightingStation || null;
          const nextBoard = seg.boardingStation || null;
          const fallbackStations = [
            prevAlight ? formatStationDisplayName(prevAlight, lang) : '',
            nextBoard ? formatStationDisplayName(nextBoard, lang) : ''
          ].filter(Boolean);
          const routeFallback = fallbackStations.length === 2 && fallbackStations[0] !== fallbackStations[1]
            ? fallbackStations.join(' → ')
            : (fallbackStations[0] || '');

          steps.push({
            stepIndex: steps.length,
            kind: 'transfer',
            mode: 'transfer',
            lineColor: '',
            actionTitle: tr.typeLabel || (lang === 'en' ? 'Transfer' : '轉乘'),
            routeText: tr.note || routeFallback,
            durationMin: 0,
            durationLabel: '',
            seg: null,
            segIndex: segIdx,
            prevSeg: prevVehSeg,
            nextSeg: seg,
            transferInfo: tr,
            boardingStation: prevAlight,
            alightingStation: nextBoard
          });
        }
      }

      const durMin = Number(seg.durationMin) > 0 ? Math.round(Number(seg.durationMin)) : 0;
      const durLabel = fmtShortDur(durMin);
      const rawLabel = getTransitSegmentLabel(seg, lang);

      if (isVeh) {
        const bName = seg.boardingStation ? formatStationDisplayName(seg.boardingStation, lang) : '';
        const aName = seg.alightingStation ? formatStationDisplayName(seg.alightingStation, lang) : '';
        const hasStationPair = Boolean(bName || aName);
        const lineName = cleanLineLabelWithStations(rawLabel, hasStationPair) || getTransitModeShortLabel(mode, lang);
        const routeText = hasStationPair
          ? [bName, aName].filter(Boolean).join(' → ')
          : (rawLabel && rawLabel !== lineName ? rawLabel : '');

        steps.push({
          stepIndex: steps.length,
          kind: 'vehicle',
          mode,
          lineColor: seg.lineColor || '',
          actionTitle: lineName,
          routeText,
          durationMin: durMin,
          durationLabel: durLabel,
          seg,
          segIndex: segIdx,
          prevSeg: prevVehSeg,
          nextSeg: null,
          transferInfo: null,
          boardingStation: seg.boardingStation || null,
          alightingStation: seg.alightingStation || null
        });
        prevVehSeg = seg;
        hadWalkSincePrevVeh = false;
      } else {
        const cleanedWalk = cleanWalkActionLabel(rawLabel, lang);
        // If this walk leads into a vehicle segment whose boardingStation has a nativeName not yet shown, keep it tidy
        const nextSeg = rawSegs[segIdx + 1];
        let routeText = cleanedWalk;
        if (!routeText && nextSeg && nextSeg.boardingStation) {
          const stName = formatStationDisplayName(nextSeg.boardingStation, lang);
          routeText = lang === 'en' ? `To ${stName}` : `往${stName}`;
        } else if (routeText && nextSeg && nextSeg.boardingStation && nextSeg.boardingStation.nativeName) {
          const nat = String(nextSeg.boardingStation.nativeName).trim();
          const norm = (s) => String(s || '').replace(/[\s（）()·・]/g, '').toLowerCase();
          if (nat && !norm(routeText).includes(norm(nat)) && !/[（(][^）)]+[）)]$/.test(routeText)) {
            routeText = lang === 'zh-Hant' ? `${routeText}（${nat}）` : `${routeText} (${nat})`;
          }
        }
        if (!routeText && toTitle) {
          routeText = lang === 'en' ? `To ${toTitle}` : `往${toTitle}`;
        }

        steps.push({
          stepIndex: steps.length,
          kind: 'walk',
          mode: mode || 'walk',
          lineColor: '',
          actionTitle: getTransitModeShortLabel(mode || 'walk', lang),
          routeText,
          durationMin: durMin,
          durationLabel: durLabel,
          seg,
          segIndex: segIdx,
          prevSeg: prevVehSeg,
          nextSeg: nextSeg || null,
          transferInfo: null,
          boardingStation: prevVehSeg && prevVehSeg.alightingStation ? prevVehSeg.alightingStation : null,
          alightingStation: nextSeg && nextSeg.boardingStation ? nextSeg.boardingStation : null
        });
        hadWalkSincePrevVeh = true;
      }
    });

    return steps;
  }

  // Single-leg transit without segments[]
  const mode = String(tc.mode || 'bus').toLowerCase();
  const isVeh = isVehMode(mode);
  const durMin = parseTransitDurationMins(tc);
  const durLabel = fmtShortDur(durMin);
  const rawText = resolveBiStr(tc.text, lang);
  const bName = tc.boardingStation ? formatStationDisplayName(tc.boardingStation, lang) : '';
  const aName = tc.alightingStation ? formatStationDisplayName(tc.alightingStation, lang) : '';
  const hasStations = Boolean(bName || aName);

  if (isVeh) {
    const lineName = cleanLineLabelWithStations(rawText, hasStations) || getTransitModeShortLabel(mode, lang);
    const routeText = hasStations
      ? [bName, aName].filter(Boolean).join(' → ')
      : ([fromTitle, toTitle].filter(Boolean).join(' → '));
    return [{
      stepIndex: 0,
      kind: 'vehicle',
      mode,
      lineColor: '',
      actionTitle: lineName,
      routeText: hasStations ? routeText : (rawText && rawText !== lineName ? rawText : routeText),
      durationMin: durMin,
      durationLabel: durLabel,
      seg: null,
      segIndex: null,
      prevSeg: null,
      nextSeg: null,
      transferInfo: null,
      boardingStation: tc.boardingStation || null,
      alightingStation: tc.alightingStation || null
    }];
  }

  const walkRoute = cleanWalkActionLabel(rawText, lang) || [fromTitle, toTitle].filter(Boolean).join(' → ');
  return [{
    stepIndex: 0,
    kind: 'walk',
    mode,
    lineColor: '',
    actionTitle: getTransitModeShortLabel(mode, lang),
    routeText: walkRoute,
    durationMin: durMin,
    durationLabel: durLabel,
    seg: null,
    segIndex: null,
    prevSeg: null,
    nextSeg: null,
    transferInfo: null,
    boardingStation: null,
    alightingStation: null
  }];
}

/**
 * Format a transit station display name cleanly with its local native signage name
 * in brackets when helpful — never producing stacked/double parentheses like `）（`.
 */
export function formatStationDisplayName(station, lang = 'zh-Hant') {
  if (!station || typeof station !== 'object') return '';
  const zhName = String(station.name || '').trim();
  const enName = String(station.nameEn || '').trim();
  const native = String(station.nativeName || '').trim();
  let base = lang === 'en' ? (enName || zhName || native) : (zhName || native || enName);
  if (!base) return '';
  if (!native) return base;

  const normCmp = (s) => String(s || '').replace(/[\s（）()·・\-_/／]/g, '').toLowerCase();
  const baseNorm = normCmp(base);
  const nativeNorm = normCmp(native);
  if (!nativeNorm || baseNorm === nativeNorm || baseNorm.includes(nativeNorm)) {
    return base;
  }

  // Prevent double/stacked brackets like "三鷹站（南口）（三鷹駅南口）"
  const trailingBracketRe = /\s*[（(]([^）)]+)[）)]\s*$/;
  if (trailingBracketRe.test(base)) {
    base = base.replace(trailingBracketRe, (_, inner) => {
      const innerTrim = String(inner || '').trim();
      return innerTrim ? ` ${innerTrim}` : '';
    }).trim();
  }

  return lang === 'zh-Hant' ? `${base}（${native}）` : `${base} (${native})`;
}

/**
 * Summarize a transit connector's boarding/alighting stations for timetable & print rows.
 * Supports both per-segment vehicle stops (e.g. ① 飯田橋站（飯田橋駅） → 三鷹站（三鷹駅） · ② 三鷹站南口 9 號巴士站（三鷹駅南口） → 吉卜力美術館巴士站)
 * and legacy top-level boardingStation / alightingStation.
 */
export function formatTransitStationsSummary(tc, lang = 'zh-Hant') {
  if (!tc || typeof tc !== 'object') return '';
  const segs = Array.isArray(tc.segments) ? tc.segments : [];
  const segPairs = [];
  segs.forEach((seg) => {
    if (!seg || typeof seg !== 'object') return;
    const bName = seg.boardingStation ? formatStationDisplayName(seg.boardingStation, lang) : '';
    const aName = seg.alightingStation ? formatStationDisplayName(seg.alightingStation, lang) : '';
    if (bName || aName) {
      segPairs.push({ mode: seg.mode, bName, aName });
    }
  });

  if (segPairs.length >= 2) {
    return segPairs
      .map((pair, idx) => {
        const icon = pair.mode === 'bus' ? '🚌' : (pair.mode === 'train' ? '🚆' : (pair.mode === 'ferry' ? '⛴️' : '🚇'));
        const names = [pair.bName, pair.aName].filter(Boolean).join(' → ');
        return `${getCircledNum(idx + 1)}${icon} ${names}`;
      })
      .join(' ｜ ');
  }
  if (segPairs.length === 1) {
    return [segPairs[0].bName, segPairs[0].aName].filter(Boolean).join(' → ');
  }

  const parts = [];
  if (tc.boardingStation) {
    const b = formatStationDisplayName(tc.boardingStation, lang);
    if (b) parts.push(b);
  }
  if (tc.alightingStation) {
    const a = formatStationDisplayName(tc.alightingStation, lang);
    if (a) parts.push(a);
  }
  return parts.join(' → ');
}

export function formatTransitSegmentsSummary(tc, lang = 'zh-Hant') {
  if (!tc || !Array.isArray(tc.segments) || !tc.segments.length) return '';
  const dict = SEG_MODE_SHORT[lang] || SEG_MODE_SHORT.en;
  return tc.segments
    .map((seg) => {
      const mName = dict[seg.mode] || dict.bus;
      const lbl = getTransitSegmentLabel(seg, lang);
      const dur = Number(seg.durationMin) > 0 ? (lang === 'zh-Hant' ? `${Math.round(seg.durationMin)}分` : `${Math.round(seg.durationMin)}m`) : '';
      if (lbl && dur) return `${lbl} ${dur}`;
      if (lbl) return lbl;
      if (dur) return `${mName} ${dur}`;
      return mName;
    })
    .filter(Boolean)
    .join(' → ');
}

export function findFixedFollowingStops(day, afterIndex) {
  if (!day || !Array.isArray(day.stops)) return [];
  const list = [];
  for (let i = afterIndex + 1; i < day.stops.length; i++) {
    const s = day.stops[i];
    if (!s || s.status === 'skipped') continue;
    const hasTiming = typeof s.startMin === 'number' || typeof s.endMin === 'number';
    if (!hasTiming) continue;
    const isFixed = Boolean(
      (s.rules && (s.rules.fixedSlotLabel || s.rules.fixedDateIso)) ||
        s.bookingStatus === 'confirmed' ||
        s.bookingRef
    );
    if (isFixed) list.push(s);
  }
  return list;
}

export function shiftFollowingStopsOnDay(day, afterIndex, deltaMin, { excludeTransitPair = null } = {}) {
  if (!day || !Array.isArray(day.stops) || !Number.isFinite(deltaMin) || Math.round(deltaMin) === 0) return 0;
  const d = Math.round(deltaMin);
  const shiftedIds = new Set();
  let count = 0;

  for (let i = afterIndex + 1; i < day.stops.length; i++) {
    const s = day.stops[i];
    if (!s || s.status === 'skipped') continue;
    const hasStart = typeof s.startMin === 'number' && Number.isFinite(s.startMin);
    const hasEnd = typeof s.endMin === 'number' && Number.isFinite(s.endMin);
    if (!hasStart && !hasEnd) continue;

    if (hasStart) s.startMin = Math.max(0, Math.min(1435, s.startMin + d));
    if (hasEnd) {
      const nextEnd = Math.max(5, Math.min(1439, s.endMin + d));
      s.endMin = hasStart && nextEnd <= s.startMin ? Math.min(1439, s.startMin + 15) : nextEnd;
    }
    if (typeof s.startMin === 'number' && typeof s.endMin === 'number' && s.endMin > s.startMin) {
      s.timeSlot = `${minutesToClock(s.startMin)}–${minutesToClock(s.endMin)}`;
    }
    shiftedIds.add(s.id);
    count += 1;
  }

  // Also shift explicit transit clocks connecting any shifted stops (excluding the just-edited transit itself)
  if (Array.isArray(day.transitConnectors) && shiftedIds.size > 0) {
    day.transitConnectors.forEach((tc) => {
      if (!tc) return;
      if (excludeTransitPair && `${tc.fromId}::${tc.toId}` === excludeTransitPair) return;
      if (shiftedIds.has(tc.fromId) || shiftedIds.has(tc.toId)) {
        const hasS = typeof tc.startMin === 'number' && Number.isFinite(tc.startMin);
        const hasE = typeof tc.endMin === 'number' && Number.isFinite(tc.endMin);
        if (hasS) tc.startMin = Math.max(0, Math.min(1435, tc.startMin + d));
        if (hasE) tc.endMin = Math.max(1, Math.min(1439, tc.endMin + d));
        if (hasS && hasE && tc.endMin > tc.startMin) {
          tc.timeSlot = `${minutesToClock(tc.startMin)}–${minutesToClock(tc.endMin)}`;
        }
      }
    });
  }

  return count;
}

const OSRM_DRIVING_ROUTE_URL = 'https://router.project-osrm.org/route/v1/driving';
const OSM_FOOT_ROUTE_URL = 'https://routing.openstreetmap.de/routed-foot/route/v1/foot';
const GOOGLE_ROUTES_ENDPOINT = 'https://routes.googleapis.com/directions/v2:computeRoutes';

export function buildAutoTransitSummary(mode, minutes, km, lang = 'zh-Hant') {
  const m = Math.max(1, Math.round(Number(minutes || 0)));
  const kmVal = Number(km);
  const hasKm = Number.isFinite(kmVal) && kmVal > 0;
  const kmStr = hasKm ? (lang === 'zh-Hant' ? `（${kmVal.toFixed(1)} km）` : ` (${kmVal.toFixed(1)} km)`) : '';

  if (mode === 'walk') {
    return lang === 'zh-Hant' ? `步行約 ${m} 分鐘${kmStr}` : `Walk ~${m} min${kmStr}`;
  }
  if (mode === 'taxi' || mode === 'car') {
    return lang === 'zh-Hant' ? `駕車／的士約 ${m} 分鐘${kmStr}` : `Drive / Taxi ~${m} min${kmStr}`;
  }
  return lang === 'zh-Hant' ? `公共交通約 ${m} 分鐘${kmStr}` : `Public transit ~${m} min${kmStr}`;
}

export async function estimateOsrmTransit(fromPt, toPt) {
  if (
    !fromPt || !toPt ||
    typeof fromPt.lat !== 'number' || typeof fromPt.lng !== 'number' ||
    typeof toPt.lat !== 'number' || typeof toPt.lng !== 'number' ||
    !Number.isFinite(fromPt.lat) || !Number.isFinite(fromPt.lng) ||
    !Number.isFinite(toPt.lat) || !Number.isFinite(toPt.lng)
  ) {
    return { ok: false, reason: 'no_coords' };
  }

  const haversineKm = (() => {
    const R = 6371;
    const toRad = (deg) => (deg * Math.PI) / 180;
    const dLat = toRad(toPt.lat - fromPt.lat);
    const dLng = toRad(toPt.lng - fromPt.lng);
    const a =
      Math.sin(dLat / 2) ** 2 +
      Math.cos(toRad(fromPt.lat)) * Math.cos(toRad(toPt.lat)) * Math.sin(dLng / 2) ** 2;
    return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  })();

  const realisticWalkMinutes = (km) => Math.max(1, Math.round((Math.max(0.05, km) / 4.5) * 60));

  const fallbackEstimate = () => {
    const roadKm = Math.max(0.1, haversineKm * 1.25);
    return {
      ok: true,
      fallback: true,
      walk: { minutes: realisticWalkMinutes(roadKm), km: Number(roadKm.toFixed(1)) },
      drive: { minutes: Math.max(2, Math.round((roadKm / 26) * 60 + 2)), km: Number(roadKm.toFixed(1)) }
    };
  };

  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return fallbackEstimate();
  }

  const queryProfile = async (profile) => {
    // Public router.project-osrm.org only serves a driving graph; use genuine pedestrian routing for foot
    const base = profile === 'foot' ? OSM_FOOT_ROUTE_URL : OSRM_DRIVING_ROUTE_URL;
    const url = `${base}/${fromPt.lng.toFixed(6)},${fromPt.lat.toFixed(6)};${toPt.lng.toFixed(6)},${toPt.lat.toFixed(6)}?overview=false`;
    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), 4800) : null;
    try {
      const resp = await fetch(url, ctrl ? { signal: ctrl.signal } : undefined);
      if (!resp.ok) return null;
      const data = await resp.json();
      const route = data && data.routes && data.routes[0];
      if (!route || typeof route.duration !== 'number' || typeof route.distance !== 'number') return null;
      const km = Number((route.distance / 1000).toFixed(1));
      const rawMins = Math.max(1, Math.round(route.duration / 60));
      return { minutes: rawMins, km, distanceKm: route.distance / 1000 };
    } catch {
      return null;
    } finally {
      if (timer) clearTimeout(timer);
    }
  };

  const [rawWalk, rawDrive] = await Promise.all([queryProfile('foot'), queryProfile('driving')]);
  if (!rawWalk && !rawDrive) return fallbackEstimate();
  const fb = fallbackEstimate();

  const drive = rawDrive
    ? { minutes: rawDrive.minutes, km: rawDrive.km }
    : fb.drive;

  // Enforce a realistic pedestrian speed sanity check (~4.5 km/h) so walking NEVER mirrors car speed
  let walk = null;
  if (rawWalk) {
    const impliedKmh = rawWalk.minutes > 0 ? (rawWalk.distanceKm / (rawWalk.minutes / 60)) : 99;
    if (impliedKmh > 7.5 || impliedKmh < 1.2) {
      walk = { minutes: realisticWalkMinutes(rawWalk.distanceKm), km: rawWalk.km };
    } else {
      walk = { minutes: rawWalk.minutes, km: rawWalk.km };
    }
  } else if (rawDrive) {
    walk = { minutes: realisticWalkMinutes(rawDrive.distanceKm), km: rawDrive.km };
  } else {
    walk = fb.walk;
  }

  return {
    ok: true,
    fallback: false,
    walk,
    drive
  };
}

/**
 * Optional Google Routes API (TRANSIT) estimator when the user configures a personal API key in Settings.
 * Gracefully reports unsupported regions (e.g., South Korea) or errors without blocking free workflows.
 */
export async function estimateGoogleTransitRoute(fromPt, toPt, apiKey) {
  const key = String(apiKey || '').trim();
  if (!key) return { ok: false, reason: 'no_key' };
  if (
    !fromPt || !toPt ||
    typeof fromPt.lat !== 'number' || typeof fromPt.lng !== 'number' ||
    typeof toPt.lat !== 'number' || typeof toPt.lng !== 'number'
  ) {
    return { ok: false, reason: 'no_coords' };
  }
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return { ok: false, reason: 'offline' };
  }

  const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = ctrl ? setTimeout(() => ctrl.abort(), 5500) : null;
  try {
    const resp = await fetch(GOOGLE_ROUTES_ENDPOINT, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Goog-Api-Key': key,
        'X-Goog-FieldMask': 'routes.duration,routes.distanceMeters,routes.legs.steps.transitDetails'
      },
      body: JSON.stringify({
        origin: { location: { latLng: { latitude: fromPt.lat, longitude: fromPt.lng } } },
        destination: { location: { latLng: { latitude: toPt.lat, longitude: toPt.lng } } },
        travelMode: 'TRANSIT'
      }),
      signal: ctrl ? ctrl.signal : undefined
    });
    if (!resp.ok) return { ok: false, reason: 'http_error', status: resp.status };
    const data = await resp.json();
    const route = data && Array.isArray(data.routes) && data.routes[0];
    if (!route || !route.duration) return { ok: false, reason: 'no_route' };
    const secs = Number(String(route.duration).replace(/s$/i, ''));
    if (!Number.isFinite(secs) || secs <= 0) return { ok: false, reason: 'no_route' };
    const minutes = Math.max(1, Math.round(secs / 60));
    const km = typeof route.distanceMeters === 'number' ? Number((route.distanceMeters / 1000).toFixed(1)) : null;

    const lineNames = [];
    const steps = (route.legs && route.legs[0] && route.legs[0].steps) || [];
    steps.forEach((st) => {
      const td = st && st.transitDetails;
      const line = td && td.transitLine;
      const lbl = (line && (line.nameShort || line.name)) || '';
      if (lbl && !lineNames.includes(lbl)) lineNames.push(lbl);
    });

    return {
      ok: true,
      minutes,
      km,
      lines: lineNames
    };
  } catch {
    return { ok: false, reason: 'error' };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * Analyze the gap, leftover Free/Buffer slot(s) (>= 15 min), and transit timing
 * between two consecutive stops.
 */
export function analyzeTransitAndBuffer(prevStop, nextStop, tc, lang = 'en') {
  const hasPrevEnd = prevStop && typeof prevStop.endMin === 'number' && Number.isFinite(prevStop.endMin);
  const hasNextStart = nextStop && typeof nextStop.startMin === 'number' && Number.isFinite(nextStop.startMin);
  const bothActive = Boolean(prevStop && nextStop && prevStop.status !== 'skipped' && nextStop.status !== 'skipped');
  const gapMin = hasPrevEnd && hasNextStart ? nextStop.startMin - prevStop.endMin : null;

  const transitMin = parseTransitDurationMins(tc);
  const hasExplicitTcClock = Boolean(
    tc &&
      typeof tc.startMin === 'number' &&
      typeof tc.endMin === 'number' &&
      tc.endMin > tc.startMin
  );

  let transitStartMin = hasExplicitTcClock ? tc.startMin : null;
  let transitEndMin = hasExplicitTcClock ? tc.endMin : null;
  let exceedsGap = false;
  let shortageMin = 0;
  let preBuffer = null;
  let postBuffer = null;

  if (gapMin != null && bothActive) {
    if (hasExplicitTcClock) {
      const tcDur = tc.endMin - tc.startMin;
      if (tc.startMin < prevStop.endMin || tc.endMin > nextStop.startMin || tcDur > gapMin) {
        exceedsGap = true;
        const overflowStart = Math.max(0, prevStop.endMin - tc.startMin);
        const overflowEnd = Math.max(0, tc.endMin - nextStop.startMin);
        shortageMin = Math.max(tcDur - Math.max(0, gapMin), overflowStart + overflowEnd, 1);
      } else {
        const beforeGap = tc.startMin - prevStop.endMin;
        const afterGap = nextStop.startMin - tc.endMin;
        if (beforeGap >= 15) {
          preBuffer = { startMin: prevStop.endMin, endMin: tc.startMin, durationMin: beforeGap };
        }
        if (afterGap >= 15) {
          postBuffer = { startMin: tc.endMin, endMin: nextStop.startMin, durationMin: afterGap };
        }
      }
    } else if (transitMin > 0) {
      if (gapMin < transitMin) {
        exceedsGap = true;
        shortageMin = transitMin - Math.max(0, gapMin);
        transitStartMin = prevStop.endMin;
        transitEndMin = prevStop.endMin + transitMin;
      } else {
        const freeMin = gapMin - transitMin;
        if (freeMin >= 15) {
          const transitStart = nextStop.startMin - transitMin;
          preBuffer = { startMin: prevStop.endMin, endMin: transitStart, durationMin: freeMin };
          transitStartMin = transitStart;
          transitEndMin = nextStop.startMin;
        } else {
          transitStartMin = prevStop.endMin;
          transitEndMin = nextStop.startMin;
        }
      }
    } else {
      // No transit duration recorded
      if (gapMin >= 15) {
        preBuffer = { startMin: prevStop.endMin, endMin: nextStop.startMin, durationMin: gapMin };
      } else if (gapMin > 0) {
        transitStartMin = prevStop.endMin;
        transitEndMin = nextStop.startMin;
      }
    }
  } else if (hasExplicitTcClock) {
    transitStartMin = tc.startMin;
    transitEndMin = tc.endMin;
  }

  let clockLabel = '';
  if (transitStartMin != null && transitEndMin != null && transitEndMin > transitStartMin) {
    const durStr = formatDurationMins(transitEndMin - transitStartMin, lang);
    clockLabel = `${minutesToClock(transitStartMin)}–${minutesToClock(transitEndMin)}${durStr ? ` (${durStr})` : ''}`;
  } else if (tc && tc.timeSlot) {
    clockLabel = tc.timeSlot;
  } else if (transitMin > 0) {
    clockLabel = formatDurationMins(transitMin, lang);
  }

  return {
    gapMin,
    transitMin,
    transitStartMin,
    transitEndMin,
    clockLabel,
    exceedsGap,
    shortageMin,
    preBuffer,
    postBuffer
  };
}

export function getTransitClockLabel(prevStop, nextStop, tc, lang) {
  const info = analyzeTransitAndBuffer(prevStop, nextStop, tc, lang);
  return info.clockLabel;
}

export function getOrderedMapProviders(trip) {
  const list = (trip && trip.mapProviders) || [];
  const def = trip && trip.defaultMapProvider;
  if (!def) return list;
  return [...list].sort((a, b) => (a.id === def ? -1 : b.id === def ? 1 : 0));
}

export function buildMapUrl(provider, query) {
  return String((provider && provider.urlTemplate) || '').replace('{query}', encodeURIComponent(query || ''));
}

export function copyText(text, onSuccess, onError) {
  const str = String(text == null ? '' : text);
  if (!str) return;
  if (typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.writeText === 'function' && (typeof window === 'undefined' || window.isSecureContext !== false)) {
    navigator.clipboard
      .writeText(str)
      .then(() => onSuccess && onSuccess())
      .catch(() => fallbackCopy(str, onSuccess, onError));
  } else {
    fallbackCopy(str, onSuccess, onError);
  }
}

function fallbackCopy(text, onSuccess, onError) {
  let ta = null;
  try {
    const prevFocus = document.activeElement;
    ta = document.createElement('textarea');
    ta.value = String(text);
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.top = '0';
    ta.style.left = '-9999px';
    ta.style.width = '2em';
    ta.style.height = '2em';
    ta.style.padding = '0';
    ta.style.border = 'none';
    ta.style.outline = 'none';
    ta.style.opacity = '0';
    ta.style.whiteSpace = 'pre';
    document.body.appendChild(ta);
    ta.focus({ preventScroll: true });
    ta.select();
    ta.setSelectionRange(0, ta.value.length);
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    ta = null;
    if (prevFocus && typeof prevFocus.focus === 'function') {
      try {
        prevFocus.focus({ preventScroll: true });
      } catch {}
    }
    if (ok && onSuccess) onSuccess();
    else if (onError) onError();
  } catch {
    if (ta && ta.parentNode) {
      try {
        ta.parentNode.removeChild(ta);
      } catch {}
    }
    if (onError) onError();
  }
}
