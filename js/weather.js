// ============================================================================
// Travel Studio v3 — Open-Meteo Live Weather Fetcher + IndexedDB Offline Cache
// ============================================================================

import * as db from './db.js';
import { ui } from './i18n.js';
import { appState, getActiveTrip, triggerRender } from './state.js';

export function weatherCodeText(code, lang) {
  const isTc = lang === 'zh-Hant';
  if (code === 0) return isTc ? '晴朗' : 'Clear';
  if (code <= 3) return isTc ? '多雲時晴' : 'Partly Cloudy';
  if (code <= 48) return isTc ? '有霧' : 'Foggy';
  if (code <= 67) return isTc ? '有雨' : 'Rain';
  if (code <= 77) return isTc ? '降雪' : 'Snow';
  if (code <= 82) return isTc ? '陣雨' : 'Showers';
  return isTc ? '雷雨／強風' : 'Storm';
}

export async function fetchLiveWeather() {
  const trip = getActiveTrip();
  const coords = trip && trip.destination && trip.destination.coordinates;
  if (!trip || !coords) return;

  appState.sheet.weatherLoading = true;
  appState.sheet.weatherErr = '';
  triggerRender();

  const url =
    `https://api.open-meteo.com/v1/forecast?latitude=${encodeURIComponent(coords.lat)}` +
    `&longitude=${encodeURIComponent(coords.lng)}` +
    '&daily=weathercode,temperature_2m_max,temperature_2m_min,windspeed_10m_max,sunrise,sunset&timezone=auto&forecast_days=7';

  try {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    if (!data || !data.daily || !data.daily.time) throw new Error('Invalid payload');

    const payload = {
      fetchedAt: new Date().toLocaleString(),
      daily: data.daily
    };
    appState.weatherCache[trip.id] = payload;
    await db.saveWeatherCache(trip.id, payload).catch(() => {});
    appState.sheet.weatherLoading = false;
    appState.sheet.weatherErr = '';
  } catch {
    appState.sheet.weatherLoading = false;
    appState.sheet.weatherErr = ui(appState.prefs.lang, 'weatherOfflineErr');
  }
  triggerRender();
}
