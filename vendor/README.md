# Local Vendor Folder (`vendor/`)

Offline-bundled third-party libraries so Travel Studio v2 never depends on external CDNs and stays cleanly ready for Capacitor Android APK packaging:

- **`maplibre-gl.js` & `maplibre-gl.css`** (`maplibre-gl@4.7.1`): Locally bundled MapLibre GL JS vector map renderer used by the interactive Map tab (`js/map.js`). Renders free OpenFreeMap vector tiles when online and degrades gracefully to a structured coordinate/stop list view offline.
