# Project Context: Port Congestion & Dwell Time Tracker (Tanjung Perak)

## Objective
Membangun sistem External Supply Chain Intelligence berbasis `gods-eye-view` untuk memantau kemacetan pelabuhan (Port Congestion Index), waktu tunggu labuh (Anchorage Waiting Time), dan durasi bongkar-muat (Berth Dwell Time) di Pelabuhan Tanjung Perak, Surabaya.

## Architecture
- **Cloud Collector (24/7):** GitHub Actions cron tiap 30 menit (Node.js `ws` -> `AISStream.io`) mengirim snapshot via HTTP POST ke Google Apps Script `doPost()`.
- **Database:** Google Sheets (`raw_snapshots`, `vessel_sessions`, `daily_metrics`).
- **API:** Google Apps Script Web App (`doGet` JSON endpoint).
- **3D Viewer (Local):** Custom modular layer di `gods-eye-view` (Cesium).

## Current Status
- [x] **Fase 1:** Recon sumber data AIS di repo `gods-eye-view`.
- [x] **Fase 2:** Validasi koordinat `geofences/tanjung_perak.geojson` & setup Google Sheets.
- [x] **Fase 3:** Implementasi collector Node.js `ws` (`ais-collector/`), GitHub Actions cron 30 menit, dan `doPost()` + `setupSheets()` di `collector.gs` (siap deploy).
- [x] **Fase 4:** Deploy `analytics.gs` & `api.gs` sebagai Web App JSON.
- [x] **Fase 5:** Integrasi custom layer `port-congestion` ke `gods-eye-view` (UI toggle, pewarnaan poligon otomatis, HUD panel).
- [ ] **Fase 6:** Pengumpulan data 14 hari & penyusunan `docs/case_study.md`.

## Technical Notes & Decisions
- **Collector Strategy (Approved):** Opsi A — tetap menggunakan `AISStream.io` via GitHub Actions cron tiap 30 menit (Node.js `ws`, jendela capture 210–240 detik / default 225 detik) yang mengirim payload kapal via HTTP `POST` (disertai `INGEST_SECRET`) ke Google Apps Script `doPost()` untuk disimpan ke Google Sheets. `AISSTREAM_API_KEY`, `GAS_WEBHOOK_URL`, dan `INGEST_SECRET` disiapkan oleh user sebagai GitHub Actions Secrets.
- **Port Scope:** Diperluas ke **4 Pelabuhan Tersibuk Indonesia**: Tanjung Priok (`IDJKT`), Tanjung Perak (`IDSUB`), Belawan (`IDBLW`), dan Makassar (`IDMAK`).
- **AIS Source:** `AISStream.io` (`wss://stream.aisstream.io/v0/stream`) menggunakan **WebSocket** (`ws`), gratis (beta), memerlukan `AISSTREAM_API_KEY`.
- **Pola Pengambilan Data di `gods-eye-view`:** Backend Vite middleware (`gods-eye-view/server/providers/vessels/ais-live.js` & `ais-store.js`) membuka 1 koneksi WebSocket persisten (global by default, bisa difilter via `AISSTREAM_BOUNDING_BOXES`), menyimpan cache in-memory (maks 50.000 kapal, TTL 30 menit), lalu mengekspos REST snapshot same-origin di `GET /api/vessels` (dan `GET /api/vessels/track?mmsi=...`) yang di-fetch oleh `gods-eye-view/src/data/aisLiveVessels.js`.
- **Implikasi untuk Fase 3 (Cloud Collector):** Google Apps Script (`UrlFetchApp`) tidak mendukung koneksi WebSocket secara native; sehingga Fase 3 perlu alternatif REST API AIS yang mencakup Indonesia atau collector ringan (mis. GitHub Actions cron + Node.js `ws`) yang mengambil snapshot dari `AISStream.io` lalu push ke Google Sheets / Apps Script Web App.
- **Struktur JSON Satu Objek Kapal (`GET /api/vessels` -> `rows[]`):**
  Field utama: `lat`, `lon`, `name`, `mmsi`, `imo`, `type` (kode string tipe kapal AIS, mis. `"70"` Cargo / `"80"` Tanker), `destination`, `length`, `beam`, `speed` (SOG dalam knots, `null` jika sentinel `>= 102.3`), `course` (COG derajat), `heading`, `last_position_UTC` (ISO string), `last_position_epoch` (detik epoch), serta opsional `virtual: true` untuk AtoN virtual.
- **Cara Registrasi Custom Layer Baru di `gods-eye-view`:**
  1. Buat modul layer (mengikuti pola `gods-eye-view/src/layers/<nama>/` + wrapper `gods-eye-view/src/app/layers/<nama>.js`) dengan kontrak `id`, `name`, `icon`, `source`, serta lifecycle `enable`/`disable`/`destroy`/`getStats`.
  2. Daftarkan instance layer ke `createLayerCatalog([...], metadata)` di `gods-eye-view/src/app/constructCatalog.js`.
  3. Daftarkan metadata state-nya di `LOCAL_ONLY_LAYER_METADATA` (`gods-eye-view/src/app/constructCatalog.js`, jika tidak butuh share-link token) atau di `LAYER_STATE_REGISTRY` (`gods-eye-view/src/data/layerState.js`).
  4. Tambahkan `id` layer ke `PANEL_GROUPS` di `gods-eye-view/src/ui/layerPanel.js` agar tampil di grup UI yang diinginkan (default fallback ke `Other layers`), serta tambahkan nama tampilannya di `LAYER_NAME_KEYS` / `PANEL_LABEL_KEYS` pada `gods-eye-view/src/ui/layerNames.js`.
- **Web App API URL:** `YOUR_GAS_WEB_APP_URL` (simpan URL asli di GitHub Secret `GAS_WEBHOOK_URL` / env lokal `VITE_PORT_CONGESTION_API_URL`)
- **Spreadsheet ID:** `YOUR_SPREADSHEET_ID` (simpan ID asli di Apps Script Property `SPREADSHEET_ID` atau jalankan sebagai container-bound script)
- **Security & Pipeline Hardening:** `doPost()` memverifikasi `payload.secret === INGEST_SECRET` secara fail-closed; `analytics.gs` memakai grace period sesi 3 jam (`ANCHORAGE -> BERTH` tetap 1 sesi), metrik `daily_metrics` dihitung dari sesi aktif unik (`WAITING` & `AT_BERTH`), serta filter nama kapal non-kargo (tugboat, warship, patroli, feri penumpang) diterapkan di collector & analytics.
