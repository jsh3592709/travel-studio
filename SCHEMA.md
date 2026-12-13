# Travel Studio v3 Data Schema (`SCHEMA.md`)

Bilingual (`zh-Hant` + `en`) schema (`schemaVersion: 3`) with full backward compatibility for importing Travel Studio v2 `.json` / `.tsbackup.json` backups and raw v1/v2 `trip-data.json` files (normalized automatically by `js/schema.js`).

---

## 1. IndexedDB Vault (`travel_studio_v3`, `travel_studio_v3_media` & `travel_studio_v3_routes`)

| Database / Object Store | Key Path | Indexes | Purpose |
| --- | --- | --- | --- |
| `travel_studio_v3` · `trips` | `id` | — | Full normalized v3 trip records (multi-trip Shelf) |
| `travel_studio_v3_media` · `attachments` | `id` | `tripId` | Dedicated sibling DB storing binary blobs / media payloads for stop & transit PDFs, QR codes, activity/station photos, and transit route images (zero version-upgrade blocking across tabs; Safari-safe sequential key-first / referenced-ID-only reads without bulk `getAll()` on Blobs) |
| `travel_studio_v3` · `weatherCache` | `tripId` | — | Cached 7-day Open-Meteo forecast JSON per trip |
| `travel_studio_v3` · `appSettings` | `key` | — | Global local-only preferences (`prefs`: `lang`, `theme`, `shelfSort`, `viewMode`, `photoSize` [`"compact" \| "medium" \| "large"`], `mapPhotoSize` [`"compact" \| "medium" \| "large"`], `photoFit` `{ compact, medium, large, map }`, `enableManualCrop`, `showHeaderPhotoSize`), **Saved Home Profile** (`homeProfile`: `homeName`, `homeAddress`, `homeLat`, `homeLng`, `hubName`, `hubAddress`, `hubLat`, `hubLng`, `preferredAirportMode`, `checkInBufferMin` — stored strictly in local `appSettings`, never leaked into Plan `.json` exports), optional place/routing config (`places`: `useGooglePlaces`, `googleApiKey`, `useGoogleRoutes`, `googleRoutesApiKey`), optional AI Transit Planner config (`transitAi`: `apiKey`, `model` [default `"gemini-3.5-flash-lite"`], `useSearchGrounding`, `routePref`), and Gemini AI assistant config/spend ledger (`ai`) |
| `travel_studio_v3_routes` · `routeCache` | `key` | — | Dedicated sibling DB caching road-following (`router.project-osrm.org`) & genuine pedestrian (`routing.openstreetmap.de/routed-foot/`) GeoJSON route coordinates keyed by rounded stop-pair coordinates (`osrm:driving:...` / `osrm:foot:...`) for instant rendering and offline availability without version-upgrade blocking across open tabs |

---

## 2. Backup Envelopes

### A. Plan Only (`.json`)
Lightweight itinerary & settings export (excludes binary attachment blobs). Travel Studio v3 exports `travel-studio-plan-v3` and seamlessly imports both `travel-studio-plan-v3` and `travel-studio-plan-v2`:
```json
{
  "format": "travel-studio-plan-v3",
  "schemaVersion": 3,
  "exportedAt": "2026-12-13T00:00:00.000Z",
  "trip": { "...v3 Trip Object..." }
}
```

### B. Full Backup (`.tsbackup.json`)
Complete portable backup bundling the trip record, serialized `attachments` (Base64 data URLs restored back to Blobs on import), and offline `weatherCache`. Travel Studio v3 exports `travel-studio-full-backup-v3` and seamlessly imports both `v3` and `v2` full backups:
```json
{
  "format": "travel-studio-full-backup-v3",
  "schemaVersion": 3,
  "exportedAt": "2026-12-13T00:00:00.000Z",
  "trip": { "...v3 Trip Object..." },
  "attachments": [
    { "id": "att-1", "tripId": "tokyo-sample", "name": "ticket.pdf", "mimeType": "application/pdf", "dataUrl": "data:..." }
  ],
  "weatherCache": { "fetchedAt": "...", "daily": {} }
}
```

---

## 3. Top-Level Trip Object

| Key | Type | Notes |
| --- | --- | --- |
| `schemaVersion` | `3` | Schema revision (`1`/`2` normalized automatically) |
| `id` | string | Unique IndexedDB primary key |
| `slug` | string | URL/filename-safe slug |
| `createdAt` / `updatedAt` | ISO string | Used for Shelf sorting (`Date Created`) |
| `startDateIso` | `YYYY-MM-DD` | Used for Shelf sorting (`Trip Start Date`) |
| `lastExportedAt` | ISO string \| null | Timestamp of last Plan or Full Backup export |
| `dirtySinceExport` | boolean | Drives the unsaved-export indicator and `←` Back confirmation modal |
| `title` / `shortTitle` / `dateRange` | bi-string | `{ "zh-Hant": "...", "en": "..." }` or plain string |
| `pax` | number | Party size |
| `home` / `destination` | object | Currencies, symbols, timezones, UTC offsets, FX defaults, speech locale, coordinates |
| `fxRate` / `displayCurrency` | number / string | Live FX rate and active currency view (`"home"` \| `"local"`) |
| `defaultMapProvider` | string | Per-trip 1-tap default map app (`"google"` universal default; overridable to `"naver"`, `"kakao"`, or `"citymapper"` in Settings) |
| `mapProviders` | array | Optional custom provider metadata; `js/maps.js` automatically provides verified mobile HTTPS single-stop & A→B directions URLs for `google`, `naver`, `kakao`, and `citymapper` |
| `flights` / `hotel` / `passes` / `budget` / `weather` | object/array | Core trip metadata; `flights` supports `transportMode` (`"plane"` \| `"train"` \| `"ferry"` \| `"car"` \| `"bus"`) plus optional per-leg `legs[].transportMode`; `hotel` includes `lat`, `lng`, `locationStatus`, `bookingRef`, `attachments`, `qrCodes`, `photos` |
| `days` | array | Ordered day objects with `stops[]`, `transitConnectors[]`, optional `startAnchor` / `endAnchor` (`{ type: "home" \| "hotel" \| "airport" \| "station" \| "custom" \| "none", label, nativeName, nativeAddress, lat, lng, timeMin, region }`), and `fallback` |
| `unassignedPlaces` | array | Unassigned `Stop` records visible in the 4-Category Directory |
| `checklist` | array | Pre-trip HKT checklist items (`priority`, `badge`, `title`, `deadline`, `note`, `done`) |
| `phrasebook` | array | `{ id, categoryId, categoryLabel, native, pronunciation, en, zhHant }` |
| `attachments` | array | Trip-level document/PDF metadata references (Phase 4) |

---

## 4. Stop Object

```json
{
  "id": "ghibli-museum",
  "placeId": null,
  "title": { "zh-Hant": "三鷹之森吉卜力美術館", "en": "Ghibli Museum, Mitaka" },
  "subtitle": { "zh-Hant": "宮崎駿動畫世界與屋頂庭園", "en": "Studio Ghibli Exhibition & Rooftop Garden" },
  "nativeName": "三鷹の森ジブリ美術館",
  "nativeAddress": "東京都三鷹市下連雀1-1-83",
  "mapQuery": "三鷹の森ジブリ美術館",
  "category": "activity",
  "kind": "core",
  "choiceRole": "primary",
  "timeSlot": "10:00–12:30",
  "startMin": 600,
  "endMin": 750,
  "duration": { "zh-Hant": "約 2.5 小時", "en": "~2.5 hrs" },
  "feeType": "paid",
  "bookable": "yes",
  "bookingWhen": { "zh-Hant": "出發前一個月 10 日香港時間 09:00 搶票", "en": "10th of prior month at 09:00 HKT" },
  "paymentMethod": "prepaid",
  "costStatus": "planned",
  "plannedCostLocal": 1000,
  "actualCostLocal": null,
  "plannedCostHome": 52,
  "actualCostHome": null,
  "costNote": { "zh-Hant": "成人 ¥1,000（指定入場時段）", "en": "Adult ¥1,000 (timed entry)" },
  "includeInTripBudget": true,
  "bookingStatus": "to_book",
  "bookingFlag": { "zh-Hant": "必須預約 · 每月 10 日開賣", "en": "Mandatory Pre-book · 10th monthly" },
  "bookingRef": "",
  "hours": { "zh-Hant": "10:00–18:00（逢週二休館）", "en": "10:00–18:00 (Closed Tue)" },
  "notes": { "zh-Hant": "館內禁止攝影；憑護照與實名門票入場。", "en": "No interior photography; bring passport matching named ticket." },
  "userNotes": "",
  "status": "pending",
  "region": "destination",
  "lat": 35.6962,
  "lng": 139.5704,
  "locationStatus": "pinned",
  "links": [
    { "id": "lnk-1", "label": "Official Website", "url": "https://www.ghibli-museum.jp/en/" }
  ],
  "attachments": [],
  "qrCodes": [],
  "photos": [],
  "rules": {
    "closedDaysOfWeek": [2],
    "closedNthWeekdays": [],
    "closedDates": [],
    "holidayVerifyDates": [],
    "fixedDateIso": "2027-05-19",
    "fixedSlotLabel": "10:00–12:30"
  }
}
```

- **`placeId`**: Optional shared place key linking repeatable scheduled occurrences of the same Directory place (e.g., visiting a hotel, favorite restaurant, or hub across multiple days) while keeping each visit's clock times, status, and personal notes independent.
- **`category`**: `"hotel"` | `"restaurant"` | `"activity"` | `"other"` (used by the 4-Category Directory, Timetable accents, and `.kml` category icons/colors).
- **`kind`**: `"core"` | `"meal"` | `"logistics"` (solid Confirmed cards on Timetable) or `"optional"` (dotted Optional card, auto-collapsed as a slim dashed bar by default with 1-tap Confirm and Activity Editor toggle).
- **`region`**: `"destination"` (default) | `"home"`. Tagging home-side airport/check-in logistics stops, `startAnchor` / `endAnchor` (`type: "home"`), and home-side transit legs as `"home"` separates them cleanly on the Map tab (`✈️ 目的地地圖` vs. `🏠 屋企往返路線`) and KML export so the destination map never zooms out across the ocean.
- **`locationStatus`**: `"pinned"` | `"unpinned"` paired with decimal `lat` / `lng` (drives the Phase 3 MapLibre interactive Map tab, cached OSRM road-following routes, offline coordinate fallback list, A→B transit map URLs, and Google My Maps `.kml` export).
- **`feeType`**: `"free"` | `"paid"`; **`bookable`**: `"yes"` | `"no"`; **`bookingWhen`**: bilingual booking window (synced with `hktWindow`); **`paymentMethod`**: `"any"` | `"card"` | `"cash_only"` | `"prepaid"` | `"pass"`.
- **`links[]`**: Saved custom website links (`{ id, label, url }`, auto-prefixed with `https://` when entered without a scheme) rendered inside each stop's `🔍 Google | ▾` split button dropdown.
- **`attachments[]`**: Multi-PDF attachment metadata (`{ id, attachmentId, name, mimeType, size, addedAt }`) referencing IndexedDB `attachments` blobs (opened Android-safely via Blob URL / download trigger, never inline `<iframe>`).
- **`qrCodes[]`**: Ticket/pass QR records (`{ id, label, attachmentId, rawText }`) replacing v1's removed "Show to Driver" space.
- **`photos[]`**: Activity photo references (`{ id, caption, attachmentId, isCover, crop }`) auto-compressed for fast offline loading; optional non-destructive `crop: { x, y, zoom } | null` framing metadata applies only in Crop mode (never overwrites original blobs); only the single `isCover: true` photo prints in A4 PDF exports (strictly capped to compact thumbnail dimensions).
- **Undo-Safe Media Unlinking:** Removing a photo, QR code, PDF, transit screenshot, or stop unlinks the reference from the trip object while keeping the IndexedDB blob intact so Undo restores it cleanly. Full Backups export only actively referenced attachments, and deleting a trip purges all associated blobs.

---

## 5. Transit Connector Object

```json
{
  "fromId": "__start_anchor__",
  "toId": "d5-ghibli",
  "activePlanIndex": 0,
  "plans": [
    {
      "id": "plan-a",
      "label": { "zh-Hant": "JR＋接駁巴士（省腳力）", "en": "JR + Shuttle Bus (Easy)" },
      "mode": "train",
      "text": { "zh-Hant": "JR 中央・總武線 → 三鷹站吉卜力接駁巴士", "en": "JR Chuo-Sobu Line → Mitaka Ghibli Shuttle Bus" },
      "extraNotes": { "zh-Hant": "於三鷹站南口 9 號巴士站轉乘吉卜力循環巴士。", "en": "Board the Ghibli shuttle at Mitaka Sta. South Exit Stop 9." },
      "duration": { "zh-Hant": "約 42 分鐘", "en": "~42 min" },
      "durationMin": 42,
      "startMin": 545,
      "endMin": 587,
      "timeSlot": "09:05–09:47",
      "fareLocal": 540,
      "fareNote": { "zh-Hant": "JR ¥320＋巴士 ¥220（Suica）", "en": "JR ¥320 + Bus ¥220 (Suica)" },
      "frequency": { "zh-Hant": "約 5–10 分鐘一班", "en": "Every 5–10 min" },
      "firstLastService": "05:15 / 23:45",
      "scheduledDepartures": { "zh-Hant": "", "en": "" },
      "nextBusBackup": { "zh-Hant": "", "en": "" },
      "region": "destination",
      "segments": [
        { "id": "d5-a1", "mode": "walk", "label": "步行至飯田橋站 JR 東口", "labelZh": "步行至飯田橋站 JR 東口", "labelEn": "Walk to Iidabashi JR East Exit", "durationMin": 5, "frequency": "", "firstLastService": "", "stopCount": null, "prevStation": null, "lineColor": "", "transferType": "", "transferNote": { "zh-Hant": "", "en": "" }, "boardingStation": null, "alightingStation": null },
        {
          "id": "d5-a2", "mode": "train", "label": "JR 中央・總武線（飯田橋 → 三鷹）", "labelZh": "JR 中央・總武線（飯田橋 → 三鷹）", "labelEn": "JR Chuo-Sobu / Rapid (Iidabashi → Mitaka)", "durationMin": 29, "frequency": { "zh-Hant": "5–8 分", "en": "5–8 min" }, "firstLastService": "",
          "stopCount": 12,
          "prevStation": { "name": "吉祥寺站", "nameEn": "Kichijoji Sta.", "nativeName": "吉祥寺駅" },
          "lineColor": "#FFD400",
          "transferType": "walk-transfer",
          "transferNote": { "zh-Hant": "由三鷹站南口出閘步行至 9 號巴士站", "en": "Exit Mitaka South Gate to Bus Stop 9" },
          "boardingStation": { "name": "飯田橋站 JR 東口", "nameEn": "Iidabashi Sta. JR East Exit", "nativeName": "飯田橋駅", "lat": 35.7021, "lng": 139.745, "type": "train", "photoAttachmentId": "", "photoCrop": null },
          "alightingStation": { "name": "三鷹站", "nameEn": "Mitaka Sta.", "nativeName": "三鷹駅", "lat": 35.7027, "lng": 139.5608, "type": "train", "photoAttachmentId": "", "photoCrop": null }
        },
        {
          "id": "d5-a3", "mode": "bus", "label": "三鷹吉卜力美術館接駁巴士（9 號月台）", "labelZh": "三鷹吉卜力美術館接駁巴士（9 號月台）", "labelEn": "Mitaka Ghibli Museum Shuttle Bus (Stop 9)", "durationMin": 8, "frequency": { "zh-Hant": "10 分", "en": "10 min" }, "firstLastService": "",
          "stopCount": 4,
          "prevStation": { "name": "萬助橋巴士站", "nameEn": "Mansukebashi Bus Stop", "nativeName": "万助橋" },
          "lineColor": "#F59E0B",
          "transferType": "",
          "transferNote": { "zh-Hant": "", "en": "" },
          "boardingStation": { "name": "三鷹站南口 9 號巴士站", "nameEn": "Mitaka Sta. South Exit Bus Stop 9", "nativeName": "三鷹駅南口 9番のりば", "lat": 35.7022, "lng": 139.5607, "type": "bus", "photoAttachmentId": "", "photoCrop": null },
          "alightingStation": { "name": "三鷹之森吉卜力美術館巴士站", "nameEn": "Ghibli Museum Bus Stop", "nativeName": "三鷹の森ジブリ美術館バス停", "lat": 35.6966, "lng": 139.5707, "type": "bus", "photoAttachmentId": "", "photoCrop": null }
        }
      ],
      "boardingStation": { "name": "飯田橋站 JR 東口", "nameEn": "Iidabashi Sta. JR East Exit", "nativeName": "飯田橋駅", "lat": 35.7021, "lng": 139.745, "type": "train", "photoAttachmentId": "", "photoCrop": null },
      "alightingStation": { "name": "三鷹之森吉卜力美術館巴士站", "nameEn": "Ghibli Museum Bus Stop", "nativeName": "三鷹の森ジブリ美術館バス停", "lat": 35.6966, "lng": 139.5707, "type": "bus", "photoAttachmentId": "", "photoCrop": null },
      "routeImages": [],
      "attachments": []
    }
  ]
}
```
- **`plans[]` & `activePlanIndex`**: Optional multiple-choice alternative plans (Plan A / B / C, up to 5 plans). Single-plan connectors keep `plans: []` and `activePlanIndex: 0`. When `plans.length >= 2`, `normalizeTransit()` and `switchTransitPlan()` mirror the active plan's fields (`mode`, `text`, `extraNotes`, `duration`, `durationMin`, `startMin`, `endMin`, `timeSlot`, `fareLocal`, `fareNote`, `frequency`, `firstLastService`, `segments`, `boardingStation`, `alightingStation`, `routeImages`, `attachments`) onto the top-level connector so Timetable, Map, KML, and A4 Print stay automatically in sync while preserving every plan's own media and never altering later stops' clocks.
- **`mode`**: `"metro"` (backward-compatible with legacy `"subway"`), `"train"` (JR / KTX / rail), `"bus"`, `"walk"`, `"taxi"`, `"ferry"`, or `"other"`.
- **`fareLocal`** / **`fareNote`**: Optional numeric fare in local destination currency (automatically converted and synced with the top-bar `HKD ⇄ Local` currency toggle) plus an optional bilingual (`{ "zh-Hant", "en" }` or legacy string) fare note (e.g., `"Suica／IC 卡"` / `"Suica / IC Card"`), displayed on Timetable rows, Map step/station cards, and A4 PDF exports.
- **`extraNotes`**: Optional bilingual (`{ "zh-Hant", "en" }` or legacy plain string) transit tips (exit numbers, platform direction, IC/cash reminders) editable in the Transit Leg Editor and auto-populated by the AI Transit Planner.
- **`durationMin`**: Optional numeric duration in minutes (paired with `startMin`/`endMin`, summed `segments[]`, or parsed fallback from `duration`) used for transit-exceeds-gap warnings and Free / Buffer slot (`>= 15 min`) calculation.
- **`frequency`** / **`firstLastService`** / **`scheduledDepartures`** / **`nextBusBackup`**: Optional transit headway (bilingual object or string, e.g. `"Every 8–10 min"`), first/last departure window (`"05:30 / 23:40"`), plus optional **Fixed Departure Slots (`指定班次`)** and **Next-Bus Backup (`錯過下班車`)** bilingual strings for sparse airport or overnight bus legs—displayed prominently in the Transit Leg Editor, timetable transit rows, Map step/station cards, and A4 PDF prints (Undo/Redo-safe).
- **`region`**: `"destination"` (default) | `"home"` (synced per plan and connector; separates home-side airport/hub transit from destination transit on the Map tab and KML export).
- **`segments[]`**: Optional multi-leg transfer steps (`{ id, mode, label, labelZh, labelEn, durationMin, frequency, firstLastService, stopCount, prevStation, lineColor, transferType, transferNote, boardingStation, alightingStation }`); empty array for simple single-mode transit. In Traditional Chinese mode `labelZh` renders strictly in Traditional Chinese (falling back to legacy `label`); in English mode `labelEn` renders in English. Vehicle segments (`metro`, `train`, `bus`, `ferry`) support:
  - **`stopCount`**: Positive integer (`共 X 站` / `X stops`).
  - **`prevStation`**: `{ name, nameEn, nativeName }` — stop immediately preceding `alightingStation` (`前一站：吉祥寺站（吉祥寺駅）`).
  - **`lineColor`**: Optional hex color (`#RRGGBB`) rendered as a contrast-safe pill on Timetable & A4 Print and as the actual colored polyline on the Map tab.
  - **`transferType`** (`"same-platform"` | `"different-platform"` | `"walk-transfer"` | `""`) & **`transferNote`** (`{ "zh-Hant", "en" }`): Describes the handoff between consecutive vehicle segments (supporting both cross-mode and **same-mode** `JR → JR` / `Metro → Metro` transfers). When segment 1's `alightingStation` and segment 2's `boardingStation` share the same station or coordinates (`<= ~120 m`), `js/map.js` automatically merges them into a single unified **`①⇄②` Transfer Station** marker showing platform transfer guidance in its preview card.
- **Anchor Endpoints**: Day Start/End anchor connectors reuse `day.transitConnectors[]` with reserved `fromId: "__start_anchor__"` or `toId: "__end_anchor__"`.
- **`boardingStation` / `alightingStation`**: Strictly optional `{ name, nameEn, nativeName, lat, lng, type: "metro" | "train" | "bus" | "ferry", photoAttachmentId, photoCrop }` waypoints (legacy `type: "subway"` normalized seamlessly to `"metro"`); formatted cleanly with non-redundant local signage in brackets without stacked parentheses (e.g. `飯田橋站 JR 東口（飯田橋駅）`). Interactive markers open a compact side-by-side Station Preview Card (with optional non-destructive `photoCrop: { x, y, zoom }`, Photo-Mode-only Google Images link, and Full Backup bundling).
- **`routeImages[]`**: Optional transit transfer/station screenshot references (`{ id, caption, attachmentId }`) viewable full-screen offline.
- **`attachments[]`**: Optional Android-safe Multi-PDF attachment metadata (`{ id, attachmentId, name, mimeType, size, addedAt }`) for train/bus tickets or timetables stored offline in `travel_studio_v3_media`, Undo-safe on unlink, and bundled in Full Backups.
- **Reconciliation:** Whenever stops are inserted, deleted, reordered, or moved between days, stale `fromId → toId` transit connectors that no longer match adjacent stops (or active Start/End anchor edges) are cleared automatically (and restored cleanly via Undo).
