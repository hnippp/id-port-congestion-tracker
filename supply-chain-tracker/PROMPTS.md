# Antigravity Execution Prompts (Fase 1 - Fase 6)

Gunakan prompt di bawah ini satu per satu secara berurutan di Google Antigravity.

---

## Fase 1: Recon Sumber Data AIS
> Baca `supply-chain-tracker/CONTEXT.md`. Kita di **Fase 1**. Inspeksi `DATA_SOURCES.md` serta kode layer vessels di `src/` dan `server/` pada repo ini. Cari tahu:
> 1. Dari mana repo ini mengambil data kapal (AIS)? REST API atau WebSocket?
> 2. Seperti apa contoh struktur JSON satu objek kapal?
> 3. Bagaimana cara mendaftarkan custom layer baru di repo ini?
> Rangkum temuannya dan update bagian `Technical Notes & Decisions` di `supply-chain-tracker/CONTEXT.md`.

---

## Fase 2: Validasi Geofence & Setup Google Sheets
> Baca `supply-chain-tracker/CONTEXT.md`. Kita di **Fase 2**.
> 1. Cek koordinat di `supply-chain-tracker/geofences/tanjung_perak.geojson`. Pastikan poligon `ANCHORAGE` dan `BERTH` sudah akurat menutupi area labuh Selat Madura dan dermaga TPS/Teluk Lamong.
> 2. Berikan daftar nama kolom (header) persis untuk 3 tab Google Sheets: `raw_snapshots`, `vessel_sessions`, dan `daily_metrics` agar cocok dengan script di folder `gas-collector/`.

---

## Fase 3: Penyesuaian Cloud Collector (Apps Script)
> Baca `supply-chain-tracker/CONTEXT.md`. Kita di **Fase 3**.
> Sesuaikan `supply-chain-tracker/gas-collector/collector.gs` agar `AIS_API_URL` dan mapping field JSON (`lat`, `lon`, `sog`, `type`, `mmsi`, `name`) cocok 100% dengan sumber data AIS dari hasil Fase 1. Jika sumber AIS bawaan repo memakai WebSocket, rekomendasikan alternatif REST API gratis yang kompatibel dengan `UrlFetchApp` Google Apps Script dan update kodenya.

---

## Fase 4: Validasi Analytics & JSON API
> Baca `supply-chain-tracker/CONTEXT.md`. Kita di **Fase 4**.
> Review `supply-chain-tracker/gas-collector/analytics.gs` dan `api.gs`. Tambahkan perhitungan `anchorage_waiting_hours` per kapal (berdasarkan kapan pertama kali MMSI muncul di zona `ANCHORAGE` hingga berpindah ke `BERTH`) dan pastikan output JSON `doGet()` juga menyertakan `avg_waiting_hours` serta `top_5_longest_waiting_vessels`.

---

## Fase 5: Integrasi Custom Layer ke `gods-eye-view`
> Baca `supply-chain-tracker/CONTEXT.md`. Kita di **Fase 5**.
> Integrasikan `src/layers/portCongestionLayer.js` ke dalam arsitektur layer `gods-eye-view` (ikuti pola layer bawaan repo). Pastikan:
> 1. Layer bisa di-toggle On/Off dari UI.
> 2. Poligon Tanjung Perak berubah warna otomatis (Hijau/Kuning/Merah) sesuai `congestion_index` dari Web App API.
> 3. HUD panel menampilkan metrik terbaru dengan rapi.

---

## Fase 6: Analisis Data & Packaging Portofolio
> Baca `supply-chain-tracker/CONTEXT.md`. Kita di **Fase 6**.
> Saya akan menempelkan data CSV hasil pengumpulan 14 hari dari Google Sheets. Bantu saya:
> 1. Menghitung statistik ringkasan (rata-rata waiting time, puncak kemacetan, tren harian).
> 2. Mengisi lengkap `supply-chain-tracker/docs/case_study.md` dengan analisis bisnis supply chain (dampak lead time & simulasi risiko demurrage).
