const API_PORT_NAMES = {
  IDJKT: 'Tanjung Priok (IDJKT)',
  IDSUB: 'Tanjung Perak (IDSUB)',
  IDBLW: 'Belawan (IDBLW)',
  IDMAK: 'Makassar (IDMAK)'
};
const API_PORT_CODES = ['IDJKT', 'IDSUB', 'IDBLW', 'IDMAK'];

function normalizeApiIso_(value) {
  if (value instanceof Date) return value.toISOString();
  const text = String(value || '').trim();
  if (!text) return null;
  const parsed = Date.parse(text);
  return isFinite(parsed) ? new Date(parsed).toISOString() : text;
}

function normalizePortCode_(value) {
  const code = String(value || 'IDSUB').trim().toUpperCase();
  return code || 'IDSUB';
}

function buildSinglePortPayload_(portCode, metricRows, rawRows, sessionRows) {
  const latestMetric = metricRows.length > 0 ? metricRows[metricRows.length - 1] : null;
  const latestTs = rawRows.length > 0
    ? normalizeApiIso_(rawRows[rawRows.length - 1][0])
    : (latestMetric ? normalizeApiIso_(latestMetric[4]) : null);

  const waitingHoursByMmsi = {};
  const anchorageSessions = [];
  sessionRows.forEach(function (r) {
    const mmsi = String(r[1] || '').trim();
    const anchorageEnterAt = normalizeApiIso_(r[4]);
    const berthEnterAt = normalizeApiIso_(r[5]);
    const waitingHours = Number(r[7]);
    const status = String(r[9] || '').trim();
    if (!mmsi) return;

    if (isFinite(waitingHours)) {
      waitingHoursByMmsi[mmsi] = waitingHours;
    }

    if (anchorageEnterAt) {
      anchorageSessions.push({
        mmsi: mmsi,
        name: String(r[2] || ('MMSI ' + mmsi)),
        ship_type: Number(r[3]) || 0,
        anchorage_enter_at: anchorageEnterAt,
        berth_enter_at: berthEnterAt,
        anchorage_waiting_hours: isFinite(waitingHours) ? waitingHours : 0,
        status: status || 'UNKNOWN',
        port_code: portCode
      });
    }
  });

  const metricAvgWait = latestMetric && latestMetric.length > 5 && latestMetric[5] !== '' && latestMetric[5] !== null
    ? Number(latestMetric[5])
    : NaN;
  let avgWaitingHours = 0;
  if (isFinite(metricAvgWait)) {
    avgWaitingHours = Math.round(metricAvgWait * 100) / 100;
  } else if (anchorageSessions.length > 0) {
    const sum = anchorageSessions.reduce(function (acc, s) {
      return acc + s.anchorage_waiting_hours;
    }, 0);
    avgWaitingHours = Math.round((sum / anchorageSessions.length) * 100) / 100;
  }

  const activeWaitingSessions = anchorageSessions.filter(function (s) {
    return s.status === 'WAITING';
  });
  const topPool = activeWaitingSessions.length > 0 ? activeWaitingSessions : anchorageSessions;
  const top5LongestWaiting = topPool
    .slice()
    .sort(function (a, b) {
      return b.anchorage_waiting_hours - a.anchorage_waiting_hours;
    })
    .slice(0, 5);

  const latestRawByMmsi = {};
  rawRows.forEach(function (r) {
    const mmsi = String(r[1] || '').trim();
    if (!mmsi) return;
    latestRawByMmsi[mmsi] = {
      lat: Number(r[4]),
      lon: Number(r[5]),
      speed: Number(r[6])
    };
  });

  const waitingByMmsi = {};
  activeWaitingSessions.forEach(function (s) {
    if (!waitingByMmsi[s.mmsi]) {
      waitingByMmsi[s.mmsi] = s;
    }
  });

  const activeWaitingVessels = Object.keys(waitingByMmsi).map(function (mmsi) {
    const s = waitingByMmsi[mmsi];
    const pos = latestRawByMmsi[mmsi] || {};
    return {
      mmsi: mmsi,
      name: s.name,
      lat: isFinite(pos.lat) ? pos.lat : null,
      lon: isFinite(pos.lon) ? pos.lon : null,
      speed: isFinite(pos.speed) ? pos.speed : null,
      anchorage_waiting_hours: s.anchorage_waiting_hours,
      port_code: portCode
    };
  });

  const congestionIndex = latestMetric ? Number(latestMetric[3]) || 0 : 0;
  const optionalNumber = function (val) {
    return val !== undefined && val !== null && val !== '' && isFinite(Number(val))
      ? Number(val)
      : null;
  };

  return {
    port: API_PORT_NAMES[portCode] || portCode,
    port_code: portCode,
    updated_at: latestTs,
    metrics: latestMetric ? {
      ships_waiting: Number(latestMetric[1]) || 0,
      ships_at_berth: Number(latestMetric[2]) || 0,
      congestion_index: congestionIndex,
      avg_waiting_hours: avgWaitingHours,
      wind_speed_kmh: optionalNumber(latestMetric[7]),
      precipitation_mm: optionalNumber(latestMetric[8]),
      wave_height_m: optionalNumber(latestMetric[9]),
      status: congestionIndex > 70 ? 'CONGESTED' : (congestionIndex > 40 ? 'MODERATE' : 'NORMAL')
    } : null,
    avg_waiting_hours: avgWaitingHours,
    top_5_longest_waiting_vessels: top5LongestWaiting,
    waiting_vessels: activeWaitingVessels
  };
}

/**
 * Membangun payload JSON multi-pelabuhan untuk endpoint Web App doGet().
 */
function buildApiPayload_(metricData, rawData, sessionData, requestedPort) {
  const metricRowsAll = Array.isArray(metricData) && metricData.length > 1 ? metricData.slice(1) : [];
  const rawRowsAll = Array.isArray(rawData) && rawData.length > 1 ? rawData.slice(1) : [];
  const sessionRowsAll = Array.isArray(sessionData) && sessionData.length > 1 ? sessionData.slice(1) : [];

  const ports = {};
  API_PORT_CODES.forEach(function (code) {
    const mRows = metricRowsAll.filter(function (r) { return normalizePortCode_(r[6]) === code; });
    const rRows = rawRowsAll.filter(function (r) { return normalizePortCode_(r[8]) === code; });
    const sRows = sessionRowsAll.filter(function (r) { return normalizePortCode_(r[10]) === code; });
    ports[code] = buildSinglePortPayload_(code, mRows, rRows, sRows);
  });

  const primaryCode = requestedPort && ports[String(requestedPort).toUpperCase()]
    ? String(requestedPort).toUpperCase()
    : 'IDSUB';
  const primary = ports[primaryCode];

  return {
    port: primary.port,
    port_code: primary.port_code,
    updated_at: primary.updated_at,
    metrics: primary.metrics,
    avg_waiting_hours: primary.avg_waiting_hours,
    top_5_longest_waiting_vessels: primary.top_5_longest_waiting_vessels,
    waiting_vessels: primary.waiting_vessels,
    ports: ports
  };
}

function doGet(e) {
  const ss = typeof getSpreadsheet_ === 'function'
    ? getSpreadsheet_()
    : SpreadsheetApp.getActiveSpreadsheet();

  const metricSheet = ss.getSheetByName('daily_metrics');
  const rawSheet = ss.getSheetByName('raw_snapshots');
  const sessionSheet = ss.getSheetByName('vessel_sessions');

  const metricData = metricSheet ? metricSheet.getDataRange().getValues() : [];
  const rawData = rawSheet ? rawSheet.getDataRange().getValues() : [];
  const sessionData = sessionSheet ? sessionSheet.getDataRange().getValues() : [];

  const requestedPort = e && e.parameter && e.parameter.port ? e.parameter.port : 'IDSUB';
  const payload = buildApiPayload_(metricData, rawData, sessionData, requestedPort);

  return ContentService
    .createTextOutput(JSON.stringify(payload))
    .setMimeType(ContentService.MimeType.JSON);
}
