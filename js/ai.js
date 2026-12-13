// ============================================================================
// Travel Studio v3 — Optional Online Gemini AI Travel Assistant
// Strictly pinned to `gemini-4-neon` with `thinkingLevel: "MEDIUM"`.
// Zero legacy `thinking_budget`, zero `MINIMAL`, strict no-fallback, spend cap.
// ============================================================================

import { bi, ui } from './i18n.js';
import { getStopClockRange, localCur, minutesToClock } from './format.js';
import { isValidLatLng } from './places.js';
import {
  normalizeLineColor,
  normalizePrevStation,
  normalizeStopCount,
  normalizeTransferType,
  normalizeTransitMode
} from './schema.js';
import { appState, getActiveTrip, saveAiState, triggerRender } from './state.js';

export const GEMINI_MODEL = 'gemini-4-neon';
export const GEMINI_THINKING_LEVEL = 'MEDIUM';
const GEMINI_ENDPOINT = `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent`;

export function computeAiSpend() {
  const ai = appState.ai;
  const totalHkd = Number(ai.totalUsd || 0) * Number(ai.usdToHkd || 7.8);
  const sessionHkd = Number(ai.sessionUsd || 0) * Number(ai.usdToHkd || 7.8);
  const cap = Number(ai.spendCapHkd || 50);
  const pct = cap > 0 ? Math.min(100, (totalHkd / cap) * 100) : 100;
  const exceeded = cap > 0 && totalHkd >= cap;
  return { totalHkd, sessionHkd, capHkd: cap, pct, exceeded };
}

function isQuotaErr(status, data, msg) {
  const m = String(msg || '').toLowerCase();
  const apiSt = data && data.error && String(data.error.status || '').toUpperCase();
  return status === 429 || apiSt === 'RESOURCE_EXHAUSTED' || m.includes('quota') || m.includes('resource_exhausted');
}

function extractNonThoughtText(data) {
  const parts = (data && data.candidates && data.candidates[0] && data.candidates[0].content && data.candidates[0].content.parts) || [];
  return parts
    .filter((p) => p && p.thought !== true && typeof p.text === 'string')
    .map((p) => p.text)
    .join('')
    .trim();
}

function buildContextPrompt(trip, lang, userQuestion) {
  const activeDay = (trip.days || []).find((d) => d.id === appState.activeTab);
  const lines = [
    `Trip: ${bi(trip.title, lang)} (${bi(trip.dateRange, lang)})`,
    `Hotel: ${bi(trip.hotel && trip.hotel.name, lang)} (${(trip.hotel && trip.hotel.nativeAddress) || ''})`,
    `Response Language: ${lang === 'zh-Hant' ? 'Traditional Chinese (繁體中文)' : 'English'}`
  ];
  if (activeDay) {
    lines.push(`Current Day: Day ${activeDay.dayNumber} (${activeDay.dateIso}) — ${bi(activeDay.zone, lang)}`);
    lines.push(
      'Stops: ' +
        (activeDay.stops || [])
          .map((s) => `${bi(s.title, lang)} [${s.nativeName || ''}] (${getStopClockRange(s)}, ${s.status})`)
          .join(' → ')
    );
  }
  lines.push(`User Question: ${userQuestion}`);
  return lines.join('\n');
}

export async function callGeminiAssistant(questionText) {
  const trip = getActiveTrip();
  const lang = appState.prefs.lang;
  const q = String(questionText || appState.sheet.aiPrompt || '').trim();
  if (!trip || !q) return;

  appState.sheet.aiPrompt = q;
  appState.sheet.aiErr = '';

  if (!navigator.onLine) {
    appState.sheet.aiErr = ui(lang, 'aiOfflineErr');
    triggerRender();
    return;
  }

  const key = String(appState.ai.apiKey || '').trim();
  if (!key) {
    appState.sheet.aiErr = ui(lang, 'aiNoKeyErr');
    triggerRender();
    return;
  }

  // Hard cap stop before any network request
  const spend = computeAiSpend();
  if (spend.exceeded) {
    appState.sheet.aiErr = ui(lang, 'aiCapExceeded');
    triggerRender();
    return;
  }

  appState.sheet.aiLoading = true;
  triggerRender();

  const payload = {
    systemInstruction: {
      parts: [
        {
          text: 'You are a concise, practical travel companion assistant. Answer in the requested language, prioritize authentic cultural/local tips, include native place names for maps/transit, and keep replies brief for mobile reading.'
        }
      ]
    },
    contents: [{ role: 'user', parts: [{ text: buildContextPrompt(trip, lang, q) }] }],
    generationConfig: {
      temperature: 0.6,
      thinkingConfig: {
        thinkingLevel: GEMINI_THINKING_LEVEL
      }
    }
  };

  try {
    const res = await fetch(`${GEMINI_ENDPOINT}?key=${encodeURIComponent(key)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const data = await res.json().catch(() => ({}));
    appState.sheet.aiLoading = false;

    if (!res.ok) {
      const errMsg = (data && data.error && data.error.message) || `HTTP ${res.status}`;
      if (isQuotaErr(res.status, data, errMsg)) {
        appState.sheet.aiErr = ui(lang, 'aiQuotaErr');
      } else {
        appState.sheet.aiErr = `API Error (${GEMINI_MODEL}): ${errMsg}`;
      }
      triggerRender();
      return;
    }

    const reply = extractNonThoughtText(data);
    const u = data && data.usageMetadata;
    if (u) {
      const inTok = Number(u.promptTokenCount || 0);
      const outTok = Number(u.candidatesTokenCount || 0) + Number(u.thoughtsTokenCount || 0);
      const callUsd =
        (inTok / 1e6) * Number(appState.ai.inputPer1M || 1.25) +
        (outTok / 1e6) * Number(appState.ai.outputPer1M || 5.0);
      appState.ai.sessionUsd = Number(appState.ai.sessionUsd || 0) + callUsd;
      appState.ai.totalUsd = Number(appState.ai.totalUsd || 0) + callUsd;
      appState.ai.calls = Number(appState.ai.calls || 0) + 1;
    }

    appState.ai.lastReply = reply || '(Empty response)';
    await saveAiState();
    triggerRender();
  } catch (err) {
    appState.sheet.aiLoading = false;
    appState.sheet.aiErr = `${ui(lang, 'aiOfflineErr')} (${(err && err.message) || 'Network'})`;
    triggerRender();
  }
}

// ============================================================================
// Phase 6: Dual-Mode AI Transit Planner (Direct Gemini API + Zero-Key Step 1->2->3)
// ============================================================================

export const TRANSIT_ROUTE_PREFS = [
  { id: 'fastest', i18nKey: 'transitAiPrefFastest', promptDesc: 'Shortest total travel time (fastest route)' },
  { id: 'fewer_transfers', i18nKey: 'transitAiPrefFewerTransfers', promptDesc: 'Fewest transfers possible (prefer direct routes)' },
  { id: 'less_walking', i18nKey: 'transitAiPrefLessWalking', promptDesc: 'Least walking distance (door-to-door convenience)' },
  { id: 'cheapest', i18nKey: 'transitAiPrefCheapest', promptDesc: 'Lowest total fare / cheapest option' },
  { id: 'bus_only', i18nKey: 'transitAiPrefBusOnly', promptDesc: 'Bus only (avoid rail/metro unless unavoidable)' },
  { id: 'train_only', i18nKey: 'transitAiPrefTrainOnly', promptDesc: 'Train / Rail only (railways, KTX, commuter rail, metro)' },
  { id: 'jr_only', i18nKey: 'transitAiPrefJrOnly', promptDesc: 'JR lines only (maximize JR Pass coverage)' },
  { id: 'walk_only', i18nKey: 'transitAiPrefWalkOnly', promptDesc: 'Walk only (pedestrian route)' }
];

function formatEndpointForPrompt(ep, lang) {
  if (!ep) return 'Unknown';
  const title = bi(ep.title || ep.name, lang) || bi(ep.title || ep.name, 'en') || 'Place';
  const native = String(ep.nativeName || '').trim();
  const addr = String(ep.nativeAddress || '').trim();
  const coords = isValidLatLng(ep.lat, ep.lng) ? `${ep.lat.toFixed(6)}, ${ep.lng.toFixed(6)}` : '';
  const bits = [title];
  if (native && native !== title) bits.push(`Local: ${native}`);
  if (addr && addr !== native) bits.push(`Addr: ${addr}`);
  if (coords) bits.push(`GPS: ${coords}`);
  return bits.join(' | ');
}

export function buildTransitAiPrompt({ trip, day, fromStop, toStop, startClock = '', routePref = 'fastest', lang = 'zh-Hant', fencedSingleLine = true }) {
  const prefObj = TRANSIT_ROUTE_PREFS.find((p) => p.id === routePref) || TRANSIT_ROUTE_PREFS[0];
  const city = bi(trip && trip.destination && trip.destination.city, lang) || bi(trip && trip.destination && trip.destination.city, 'en') || '';
  const country = bi(trip && trip.destination && trip.destination.country, lang) || bi(trip && trip.destination && trip.destination.country, 'en') || '';
  const cur = localCur(trip);
  const dateStr = (day && day.dateIso) || (trip && trip.startDateIso) || '';
  const depTime =
    String(startClock || '').trim() ||
    (fromStop && typeof fromStop.endMin === 'number' ? minutesToClock(fromStop.endMin) : '') ||
    (fromStop && typeof fromStop.timeMin === 'number' ? minutesToClock(fromStop.timeMin) : '') ||
    '09:00';
  const targetLangDesc = lang === 'zh-Hant'
    ? 'Strict Traditional Chinese (繁體中文) in all Zh fields (NO mixed English words in Zh labels or notes), English in En fields, and exact local signage script in station nativeName'
    : 'English in En fields, strict Traditional Chinese (繁體中文) in Zh fields, and exact local signage script in station nativeName';

  const outputInstruction = fencedSingleLine
    ? 'Plan the best real-world door-to-door transit route for this travel leg. Wrap your answer inside ONE fenced markdown code block (```json ... ```) containing ONLY compact single-line (minified) valid JSON with NO extra text, comments, or line breaks inside the code block.'
    : 'Plan the best real-world door-to-door transit route for this travel leg and return ONLY a single valid JSON object (no markdown commentary outside JSON).';

  const formatHeading = fencedSingleLine
    ? 'Output format — return ONE ```json code block containing compact single-line (minified) JSON matching this exact schema:'
    : 'Return ONLY JSON matching this exact schema:';

  const exampleJson =
    '{"mode":"train","durationMin":85,"fareLocal":1500,"fareNoteZh":"Suica／IC 卡","fareNoteEn":"Suica / IC Card","summaryZh":"JR 總武線快速 → 錦糸町轉乘 JR 中央・總武線各停","summaryEn":"JR Sobu Rapid → Transfer at Kinshicho to JR Chuo-Sobu Local","extraNotesZh":"於錦糸町站由 3 號月台轉往 1 號月台乘黃色各停列車，由飯田橋東口步行 7 分鐘。","extraNotesEn":"At Kinshicho Sta., change from Track 3 to Track 1 for yellow Chuo-Sobu Local; walk 7 min from Iidabashi East Exit.","frequencyZh":"約 15–30 分鐘一班","frequencyEn":"Every 15–30 min","firstLastService":"06:50 / 22:30","scheduledDeparturesZh":"06:50 / 07:20 / 07:50","scheduledDeparturesEn":"06:50 / 07:20 / 07:50","nextBusBackupZh":"錯過 06:50 可改乘 07:20 班次","nextBusBackupEn":"If missed 06:50, take next 07:20 departure","boardingStation":{"name":"成田機場第 2 候機樓站","nameEn":"Narita Airport Terminal 2 Sta.","nativeName":"空港第2ビル駅","type":"train","lat":35.7731,"lng":140.3877},"alightingStation":{"name":"飯田橋站 JR 東口","nameEn":"Iidabashi Sta. JR East Exit","nativeName":"飯田橋駅","type":"train","lat":35.7021,"lng":139.745},"segments":[{"mode":"train","labelZh":"JR 總武線快速（成田二航 → 錦糸町）","labelEn":"JR Sobu Rapid (Airport T2 → Kinshicho)","durationMin":62,"frequency":"30–60 min","stopCount":9,"prevStation":{"name":"新小岩站","nameEn":"Shin-Koiwa Sta.","nativeName":"新小岩駅"},"lineColor":"#007AC0","boardingStation":{"name":"成田機場第 2 候機樓站","nameEn":"Narita Airport Terminal 2 Sta.","nativeName":"空港第2ビル駅","type":"train","lat":35.7731,"lng":140.3877},"alightingStation":{"name":"錦糸町站","nameEn":"Kinshicho Sta.","nativeName":"錦糸町駅","type":"train","lat":35.6967,"lng":139.8144}},{"mode":"train","labelZh":"JR 中央・總武線各停（錦糸町 → 飯田橋）","labelEn":"JR Chuo-Sobu Local (Kinshicho → Iidabashi)","durationMin":16,"frequency":"4–6 min","stopCount":6,"prevStation":{"name":"水道橋站","nameEn":"Suidobashi Sta.","nativeName":"水道橋駅"},"lineColor":"#FFD400","transferType":"different-platform","transferNoteZh":"錦糸町站 3→1 號月台轉乘","transferNoteEn":"Kinshicho Sta. Track 3 → Track 1","boardingStation":{"name":"錦糸町站","nameEn":"Kinshicho Sta.","nativeName":"錦糸町駅","type":"train","lat":35.6967,"lng":139.8144},"alightingStation":{"name":"飯田橋站 JR 東口","nameEn":"Iidabashi Sta. JR East Exit","nativeName":"飯田橋駅","type":"train","lat":35.7021,"lng":139.745}},{"mode":"walk","labelZh":"由飯田橋東口步行至目的地","labelEn":"Walk from Iidabashi East Exit","durationMin":7,"frequency":""}]}';

  const rules = [
    '- Use "metro" for urban subway/metro/MRT, "train" for JR/KTX/intercity/commuter railways, "bus" for buses, "walk" for walking, "taxi" for taxi/car, "ferry" for ferries.',
    '- Keep ALL *Zh fields (summaryZh, extraNotesZh, fareNoteZh, frequencyZh, scheduledDeparturesZh, nextBusBackupZh, segments[].labelZh, segments[].transferNoteZh, station.name, prevStation.name) in 100% pure Traditional Chinese (繁體中文) — NEVER mix English words/phrases into Zh labels; put English in *En / nameEn and exact local signage (e.g. Japanese/Korean) in nativeName without nested brackets.',
    '- Include multi-leg "segments" whenever transfers or walking legs exist (e.g. Walk → Train → Train → Walk); sum of segment durations should match durationMin.',
    '- IMPORTANT FOR SAME-MODE TRANSFERS: Whenever a route transfers between TWO lines of the SAME mode (e.g. JR → JR or Metro → Metro), ALWAYS output TWO SEPARATE CONSECUTIVE vehicle segments — each with its own official hex "lineColor", integer "stopCount", "prevStation" (the station immediately before alighting, with name, nameEn, nativeName), and boardingStation / alightingStation. Use the EXACT SAME interchange station coordinates on Segment 1 alightingStation and Segment 2 boardingStation so the map merges them into a unified transfer pin.',
    '- On every vehicle segment ("metro", "train", "bus", "ferry"), populate: "stopCount" (integer number of stops), "prevStation" ({"name","nameEn","nativeName"} right before alighting), official hex "lineColor" (e.g. "#007AC0", "#FFD400", "#009BBF"), and accurate per-segment "boardingStation" and "alightingStation" (with name, nameEn, nativeName, type, lat, lng).',
    '- On the SECOND (and subsequent) vehicle segment after any transfer, set "transferType" to one of "same-platform" | "different-platform" | "walk-transfer", plus bilingual "transferNoteZh" and "transferNoteEn" (platform numbers or walk hint).',
    '- For sparse, fixed-timetable, or airport/overnight buses & express trains, populate "scheduledDeparturesZh"/"scheduledDeparturesEn" (key departure times) and "nextBusBackupZh"/"nextBusBackupEn" (what to catch if you miss the target slot); omit or set empty string "" for frequent urban metro lines.',
    '- Set boardingStation / alightingStation to null if walk-only or taxi door-to-door.',
    `- Express fareLocal as a single plain number in ${cur} (0 if walking/free).`
  ];
  if (fencedSingleLine) {
    rules.push('- IMPORTANT: Put the JSON inside a single ```json ... ``` fenced code block as ONE compact minified line (no pretty-printing, no newlines, no comments or extra prose inside the block) so it can be copied in 1 tap.');
  }

  return [
    outputInstruction,
    '',
    `Destination City: ${[city, country].filter(Boolean).join(', ') || 'See coordinates'}`,
    `Local Currency: ${cur}`,
    `Scheduled Date & Departure Time: ${dateStr ? `${dateStr} ` : ''}${depTime} (local time)`,
    `Route Preference: ${prefObj.promptDesc}`,
    `Origin (From): ${formatEndpointForPrompt(fromStop, lang)}`,
    `Destination (To): ${formatEndpointForPrompt(toStop, lang)}`,
    `Language: ${targetLangDesc}`,
    '',
    formatHeading,
    '```json',
    exampleJson,
    '```',
    '',
    'Rules:',
    ...rules
  ].join('\n');
}

function tryJsonParseLoose(str) {
  const cleaned = String(str || '')
    .trim()
    .replace(/^\uFEFF/, '')
    .replace(/[“”]/g, '"')
    .replace(/,\s*([}\]])/g, '$1');
  try {
    return JSON.parse(cleaned);
  } catch {
    return null;
  }
}

function extractBalancedJsonObjects(text) {
  const candidates = [];
  const src = String(text || '');
  let depth = 0;
  let start = -1;
  let inString = false;
  let escaped = false;

  for (let i = 0; i < src.length; i += 1) {
    const ch = src[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
      continue;
    }
    if (ch === '{') {
      if (depth === 0) start = i;
      depth += 1;
    } else if (ch === '}') {
      if (depth > 0) {
        depth -= 1;
        if (depth === 0 && start >= 0) {
          candidates.push(src.slice(start, i + 1));
          start = -1;
        }
      }
    }
  }
  return candidates;
}

function parseStationFromAi(rawSt, fallbackMode) {
  if (!rawSt || typeof rawSt !== 'object') return null;
  const name = String(rawSt.name || rawSt.nameZh || rawSt.displayName || '').trim();
  const nameEn = String(rawSt.nameEn || rawSt.englishName || '').trim();
  const nativeName = String(rawSt.nativeName || rawSt.localName || '').trim();
  const latNum = rawSt.lat != null && rawSt.lat !== '' ? Number(rawSt.lat) : null;
  const lngNum = rawSt.lng != null && rawSt.lng !== '' ? Number(rawSt.lng) : null;
  const hasCoords = isValidLatLng(latNum, lngNum);
  if (!name && !nameEn && !nativeName && !hasCoords) return null;
  const rawType = String(rawSt.type || fallbackMode || '').toLowerCase().trim();
  const type = rawType === 'bus'
    ? 'bus'
    : rawType === 'ferry'
      ? 'ferry'
      : (rawType === 'train' || rawType === 'jr' || rawType === 'ktx' || rawType === 'rail' ? 'train' : 'metro');
  return {
    name: name || nativeName || nameEn,
    nameEn,
    nativeName: nativeName || (/[^\u0000-\u007F]/.test(name) ? name : ''),
    type,
    lat: hasCoords ? Number(latNum.toFixed(6)) : null,
    lng: hasCoords ? Number(lngNum.toFixed(6)) : null
  };
}

function extractBiFieldFromAi(obj, baseKey, zhKeys = [], enKeys = [], fallbackKeys = []) {
  const rawBase = obj[baseKey];
  let zh = '';
  let en = '';
  if (rawBase && typeof rawBase === 'object') {
    zh = String(rawBase['zh-Hant'] || rawBase.zh || '').trim();
    en = String(rawBase.en || '').trim();
  }
  for (const k of zhKeys) {
    if (!zh && typeof obj[k] === 'string' && obj[k].trim()) zh = obj[k].trim();
  }
  for (const k of enKeys) {
    if (!en && typeof obj[k] === 'string' && obj[k].trim()) en = obj[k].trim();
  }
  let plain = typeof rawBase === 'string' ? rawBase.trim() : '';
  if (!plain) {
    for (const k of fallbackKeys) {
      if (typeof obj[k] === 'string' && obj[k].trim()) {
        plain = obj[k].trim();
        break;
      }
    }
  }
  if (zh || en) {
    return {
      bi: { 'zh-Hant': zh || plain || en, en: en || plain || zh },
      plain: zh || en || plain
    };
  }
  return {
    bi: plain ? { 'zh-Hant': plain, en: plain } : null,
    plain
  };
}

/**
 * Robustly extract and normalize structured transit route data from raw AI output
 * (handles raw JSON, fenced ```json blocks, or JSON embedded inside grounded prose).
 */
export function parseTransitAiResponse(rawText) {
  const txt = String(rawText || '').trim();
  if (!txt) return { ok: false, reason: 'empty' };

  let parsed = null;

  // 1. Try fenced code blocks first (supports ```json, ``` json, or bare ```)
  const fenceMatches = [...txt.matchAll(/```\s*(?:json|js|javascript)?\s*([\s\S]*?)```/gi)];
  for (const m of fenceMatches) {
    const attempt = tryJsonParseLoose(m[1]);
    if (attempt && typeof attempt === 'object' && !Array.isArray(attempt)) {
      parsed = attempt;
      break;
    }
    const innerObjs = extractBalancedJsonObjects(m[1]).sort((a, b) => b.length - a.length);
    for (const blk of innerObjs) {
      const innerAttempt = tryJsonParseLoose(blk);
      if (innerAttempt && typeof innerAttempt === 'object' && !Array.isArray(innerAttempt)) {
        parsed = innerAttempt;
        break;
      }
    }
    if (parsed) break;
  }

  // 2. Try direct parse
  if (!parsed) {
    const direct = tryJsonParseLoose(txt);
    if (direct && typeof direct === 'object' && !Array.isArray(direct)) {
      parsed = direct;
    }
  }

  // 3. Scan for balanced JSON objects inside surrounding prose
  if (!parsed) {
    const blocks = extractBalancedJsonObjects(txt).sort((a, b) => b.length - a.length);
    for (const blk of blocks) {
      const attempt = tryJsonParseLoose(blk);
      if (attempt && typeof attempt === 'object' && !Array.isArray(attempt)) {
        if ('mode' in attempt || 'durationMin' in attempt || 'summary' in attempt || 'segments' in attempt || 'text' in attempt) {
          parsed = attempt;
          break;
        }
      }
    }
  }

  if (!parsed || typeof parsed !== 'object') {
    return { ok: false, reason: 'invalid_json' };
  }

  const rawSegments = Array.isArray(parsed.segments) ? parsed.segments : (Array.isArray(parsed.steps) ? parsed.steps : []);
  const segments = rawSegments
    .filter((s) => s && typeof s === 'object')
    .map((s) => {
      const segMode = normalizeTransitMode(s.mode || s.type, 'bus');
      const labelObj = s.label && typeof s.label === 'object' ? s.label : null;
      const rawLabel = typeof s.label === 'string'
        ? s.label.trim()
        : String(s.line || s.instruction || s.name || '').trim();
      const labelZh = String(s.labelZh || s.label_zh || (labelObj && (labelObj['zh-Hant'] || labelObj.zh)) || '').trim();
      const labelEn = String(s.labelEn || s.label_en || (labelObj && labelObj.en) || '').trim();
      const label = labelZh || rawLabel || labelEn;
      const dNum = Number(s.durationMin ?? s.duration ?? s.minutes);
      const durationMin = Number.isFinite(dNum) && dNum > 0 ? Math.round(dNum) : null;
      const freqExtracted = extractBiFieldFromAi(s, 'frequency', ['frequencyZh', 'frequency_zh'], ['frequencyEn', 'frequency_en'], ['headway']);
      const frequency = freqExtracted.bi && freqExtracted.bi['zh-Hant'] !== freqExtracted.bi.en
        ? freqExtracted.bi
        : freqExtracted.plain;
      const segBoard = parseStationFromAi(s.boardingStation || s.boarding_station, segMode);
      const segAlight = parseStationFromAi(s.alightingStation || s.alighting_station, segMode);
      const stopCount = normalizeStopCount(s.stopCount ?? s.stop_count ?? s.stops ?? s.numStops ?? s.num_stops);
      const rawPrev = s.prevStation ?? s.prev_station ?? s.previousStation ?? s.previous_station;
      let prevStation = null;
      if (rawPrev && typeof rawPrev === 'object') {
        prevStation = normalizePrevStation({
          name: rawPrev.name || rawPrev.nameZh || rawPrev['zh-Hant'] || rawPrev.zh || '',
          nameEn: rawPrev.nameEn || rawPrev.en || rawPrev.englishName || '',
          nativeName: rawPrev.nativeName || rawPrev.localName || ''
        });
      } else if (typeof rawPrev === 'string' && rawPrev.trim()) {
        prevStation = normalizePrevStation(rawPrev);
      } else if (s.prevStationZh || s.prevStationEn || s.prevStationNative) {
        prevStation = normalizePrevStation({
          name: s.prevStationZh || '',
          nameEn: s.prevStationEn || '',
          nativeName: s.prevStationNative || ''
        });
      }
      const lineColor = normalizeLineColor(s.lineColor || s.line_color || s.color || s.hexColor);
      const transferType = normalizeTransferType(s.transferType || s.transfer_type || s.interchangeType);
      const transferNoteEx = extractBiFieldFromAi(
        s,
        'transferNote',
        ['transferNoteZh', 'transfer_note_zh', 'platformNoteZh'],
        ['transferNoteEn', 'transfer_note_en', 'platformNoteEn'],
        ['transfer_note', 'platformNote', 'platform']
      );
      const transferNote = transferNoteEx.bi && transferNoteEx.bi['zh-Hant'] !== transferNoteEx.bi.en
        ? transferNoteEx.bi
        : transferNoteEx.plain;
      if (!label && !labelZh && !labelEn && durationMin == null && !segBoard && !segAlight) return null;
      return {
        mode: segMode,
        label,
        labelZh: labelZh || (rawLabel && /[\u4E00-\u9FFF]/.test(rawLabel) ? rawLabel : ''),
        labelEn: labelEn || (rawLabel && !/[\u4E00-\u9FFF]/.test(rawLabel) ? rawLabel : ''),
        durationMin,
        frequency,
        stopCount,
        prevStation,
        lineColor,
        transferType,
        transferNote,
        boardingStation: segBoard,
        alightingStation: segAlight
      };
    })
    .filter(Boolean);

  let mode = parsed.mode ? normalizeTransitMode(parsed.mode, '') : '';
  if (!mode) {
    const nonWalk = segments.find((s) => s.mode !== 'walk');
    mode = (nonWalk && nonWalk.mode) || (segments[0] && segments[0].mode) || 'bus';
  }

  const segSum = segments.reduce((sum, s) => sum + (s.durationMin || 0), 0);
  const rawDur = Number(parsed.durationMin ?? parsed.totalDurationMin ?? parsed.duration_min ?? parsed.minutes);
  const durationMin = Number.isFinite(rawDur) && rawDur > 0 ? Math.round(rawDur) : (segSum > 0 ? segSum : null);

  let fareLocal = null;
  const rawFare = parsed.fareLocal ?? parsed.fare ?? parsed.priceLocal ?? parsed.costLocal ?? parsed.price;
  if (typeof rawFare === 'number' && Number.isFinite(rawFare) && rawFare >= 0) {
    fareLocal = Math.round(rawFare * 100) / 100;
  } else if (typeof rawFare === 'string' && rawFare.trim()) {
    const numMatch = rawFare.replace(/,/g, '').match(/\d+(?:\.\d+)?/);
    if (numMatch) {
      const v = Number(numMatch[0]);
      if (Number.isFinite(v) && v >= 0) fareLocal = Math.round(v * 100) / 100;
    }
  }

  const fareNoteEx = extractBiFieldFromAi(parsed, 'fareNote', ['fareNoteZh', 'fare_note_zh'], ['fareNoteEn', 'fare_note_en'], ['fare_note', 'paymentNote']);
  const summaryEx = extractBiFieldFromAi(parsed, 'summary', ['summaryZh', 'summary_zh'], ['summaryEn', 'summary_en'], ['routeSummary', 'text']);
  const extraNotesEx = extractBiFieldFromAi(parsed, 'extraNotes', ['extraNotesZh', 'extra_notes_zh'], ['extraNotesEn', 'extra_notes_en'], ['extra_notes', 'notes', 'tips']);
  const freqEx = extractBiFieldFromAi(parsed, 'frequency', ['frequencyZh', 'frequency_zh'], ['frequencyEn', 'frequency_en'], ['headway']);
  const schedDepEx = extractBiFieldFromAi(
    parsed,
    'scheduledDepartures',
    ['scheduledDeparturesZh', 'scheduled_departures_zh', 'departuresZh'],
    ['scheduledDeparturesEn', 'scheduled_departures_en', 'departuresEn'],
    ['scheduled_departures', 'fixedDepartures', 'departureTimes']
  );
  const nextBusEx = extractBiFieldFromAi(
    parsed,
    'nextBusBackup',
    ['nextBusBackupZh', 'next_bus_backup_zh', 'backupBusZh'],
    ['nextBusBackupEn', 'next_bus_backup_en', 'backupBusEn'],
    ['next_bus_backup', 'missedBusBackup', 'backupSlot']
  );

  const firstLastService = String(parsed.firstLastService || parsed.first_last_service || parsed.serviceHours || '').trim();
  const segBoards = segments.map((s) => s.boardingStation).filter(Boolean);
  const segAlights = segments.map((s) => s.alightingStation).filter(Boolean);
  const boardingStation = parseStationFromAi(parsed.boardingStation || parsed.boarding_station, mode) || segBoards[0] || null;
  const alightingStation = parseStationFromAi(parsed.alightingStation || parsed.alighting_station, mode) || segAlights[segAlights.length - 1] || null;

  if (!summaryEx.plain && !durationMin && !segments.length && !boardingStation && !alightingStation && fareLocal == null) {
    return { ok: false, reason: 'empty_payload' };
  }

  return {
    ok: true,
    data: {
      mode,
      durationMin,
      fareLocal,
      fareNote: fareNoteEx.plain,
      fareNoteBi: fareNoteEx.bi,
      summary: summaryEx.plain,
      summaryBi: summaryEx.bi,
      extraNotes: extraNotesEx.plain,
      extraNotesBi: extraNotesEx.bi,
      frequency: freqEx.plain,
      frequencyBi: freqEx.bi,
      firstLastService,
      scheduledDepartures: schedDepEx.plain,
      scheduledDeparturesBi: schedDepEx.bi,
      nextBusBackup: nextBusEx.plain,
      nextBusBackupBi: nextBusEx.bi,
      boardingStation,
      alightingStation,
      segments
    }
  };
}

/**
 * Mode A: 1-Tap Direct Gemini API Transit Planner.
 * Uses Settings `transitAi` model (default `gemini-3.5-flash-lite`) + optional Google Search Grounding.
 * Safeguard #1: Always extracts via `parseTransitAiResponse`, and automatically retries without
 * `responseMimeType` if the REST API returns HTTP 400 when combining `google_search` + JSON MIME.
 */
export async function callGeminiTransitPlanner({ trip, day, fromStop, toStop, startClock = '', routePref = 'fastest', lang = 'zh-Hant' }) {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return { ok: false, reason: 'offline', message: ui(lang, 'transitAiModeAOffline') };
  }

  const key = String((appState.transitAi && appState.transitAi.apiKey) || (appState.ai && appState.ai.apiKey) || '').trim();
  if (!key) {
    return { ok: false, reason: 'no_key', message: ui(lang, 'transitAiModeANoKey') };
  }

  const model = String((appState.transitAi && appState.transitAi.model) || '').trim() || 'gemini-3.5-flash-lite';
  const useGrounding = Boolean(appState.transitAi && appState.transitAi.useSearchGrounding);
  const promptText = buildTransitAiPrompt({ trip, day, fromStop, toStop, startClock, routePref, lang, fencedSingleLine: false });
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(key)}`;

  const sendRequest = async ({ includeJsonMime }) => {
    const generationConfig = { temperature: 0.2 };
    if (includeJsonMime) {
      generationConfig.responseMimeType = 'application/json';
    }
    const payload = {
      contents: [{ role: 'user', parts: [{ text: promptText }] }],
      generationConfig
    };
    if (useGrounding) {
      payload.tools = [{ google_search: {} }];
    }
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const data = await res.json().catch(() => ({}));
    return { res, data };
  };

  try {
    let { res, data } = await sendRequest({ includeJsonMime: true });

    // Safeguard #1: Automatic retry without responseMimeType if 400 when combining Search Grounding + JSON MIME
    if (!res.ok && res.status === 400 && useGrounding) {
      ({ res, data } = await sendRequest({ includeJsonMime: false }));
    }

    if (!res.ok) {
      const errMsg = (data && data.error && data.error.message) || `HTTP ${res.status}`;
      return {
        ok: false,
        reason: isQuotaErr(res.status, data, errMsg) ? 'quota' : 'http_error',
        message: ui(lang, 'transitAiModeAError', { err: errMsg })
      };
    }

    const rawReply = extractNonThoughtText(data);
    const parsed = parseTransitAiResponse(rawReply);
    if (!parsed.ok) {
      return {
        ok: false,
        reason: 'parse_error',
        rawReply,
        message: ui(lang, 'transitAiParseErr')
      };
    }
    return { ok: true, data: parsed.data, rawReply };
  } catch (err) {
    return {
      ok: false,
      reason: 'network',
      message: ui(lang, 'transitAiModeAError', { err: (err && err.message) || 'Network' })
    };
  }
}
