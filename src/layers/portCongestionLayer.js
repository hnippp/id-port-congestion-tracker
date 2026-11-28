/**
 * Custom Layer: Tanjung Perak Port Congestion & Dwell Time Tracker
 * Mengambil data dari Google Apps Script Web App dan merender poligon status di Cesium.
 */

const PORT_CONFIG = {
  API_URL:
    (typeof import.meta !== 'undefined' && import.meta.env?.VITE_PORT_CONGESTION_API_URL) ||
    (typeof window !== 'undefined' && window.__PORT_CONGESTION_API_URL__) ||
    'YOUR_GAS_WEB_APP_URL',
  GEOJSON_PATH: '/supply-chain-tracker/geofences/tanjung_perak.geojson',
  REFRESH_INTERVAL_MS: 5 * 60 * 1000 // Refresh tiap 5 menit
};

export class PortCongestionLayer {
  constructor(viewer) {
    this.viewer = viewer;
    this.dataSource = null;
    this.timer = null;
    this.latestData = null;
  }

  async enable() {
    await this.loadGeofence();
    await this.refreshData();
    this.timer = setInterval(() => this.refreshData(), PORT_CONFIG.REFRESH_INTERVAL_MS);
  }

  disable() {
    if (this.timer) clearInterval(this.timer);
    if (this.dataSource) {
      this.viewer.dataSources.remove(this.dataSource);
      this.dataSource = null;
    }
  }

  async loadGeofence() {
    if (!window.Cesium) return;
    this.dataSource = await window.Cesium.GeoJsonDataSource.load(PORT_CONFIG.GEOJSON_PATH, {
      strokeWidth: 2,
      clampToGround: true
    });
    await this.viewer.dataSources.add(this.dataSource);
  }

  async refreshData() {
    if (!PORT_CONFIG.API_URL || PORT_CONFIG.API_URL === 'YOUR_GAS_WEB_APP_URL') {
      console.warn(
        '[PortCongestionLayer] API_URL belum dikonfigurasi (set VITE_PORT_CONGESTION_API_URL atau window.__PORT_CONGESTION_API_URL__).',
      );
      return;
    }
    try {
      const res = await fetch(PORT_CONFIG.API_URL);
      this.latestData = await res.json();
      this.updatePolygonColors();
      this.renderHudPanel();
    } catch (err) {
      console.error('[PortCongestionLayer] Gagal mengambil data:', err);
    }
  }

  updatePolygonColors() {
    if (!this.dataSource || !this.latestData?.metrics) return;
    const Cesium = window.Cesium;
    const index = this.latestData.metrics.congestion_index || 0;

    // Hijau (0-40), Kuning (41-70), Merah (71-100)
    const color = index > 70
      ? Cesium.Color.RED.withAlpha(0.45)
      : index > 40
        ? Cesium.Color.YELLOW.withAlpha(0.45)
        : Cesium.Color.LIME.withAlpha(0.35);

    this.dataSource.entities.values.forEach(entity => {
      if (entity.polygon) {
        entity.polygon.material = color;
        entity.polygon.outlineColor = Cesium.Color.WHITE;
      }
    });
  }

  renderHudPanel() {
    let panel = document.getElementById('port-congestion-hud');
    if (!panel) {
      panel = document.createElement('div');
      panel.id = 'port-congestion-hud';
      panel.style.cssText = `
        position: fixed; bottom: 20px; left: 20px; z-index: 9999;
        background: rgba(15, 23, 42, 0.85); color: #f8fafc;
        padding: 12px 16px; border-radius: 8px; font-family: monospace;
        border: 1px solid rgba(255,255,255,0.15); min-width: 240px;
      `;
      document.body.appendChild(panel);
    }

    const m = this.latestData?.metrics;
    if (!m) {
      panel.innerHTML = '<b>Tanjung Perak Tracker</b><br/>Menunggu data...';
      return;
    }

    const avgWait = m.avg_waiting_hours ?? this.latestData?.avg_waiting_hours ?? 0;
    const topVessel = Array.isArray(this.latestData?.top_5_longest_waiting_vessels)
      ? this.latestData.top_5_longest_waiting_vessels[0]
      : null;
    const topLine = topVessel
      ? `<div style="font-size:11px; margin-top:4px;">Terlama: <b>${topVessel.name}</b> (${topVessel.anchorage_waiting_hours} jam)</div>`
      : '';

    panel.innerHTML = `
      <div style="font-weight:bold; margin-bottom:6px;">⚓ TANJUNG PERAK (IDSUB)</div>
      <div>Status: <b>${m.status}</b> (${m.congestion_index}/100)</div>
      <div>Antre (Anchorage): ${m.ships_waiting} kapal</div>
      <div>Sandar (Berth): ${m.ships_at_berth} kapal</div>
      <div>Rata-rata Tunggu: ${avgWait} jam</div>
      ${topLine}
      <div style="font-size:11px; opacity:0.7; margin-top:6px;">
        Update: ${this.latestData.updated_at || '-'}
      </div>
    `;
  }
}
