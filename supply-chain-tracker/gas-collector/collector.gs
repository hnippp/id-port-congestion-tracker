const CONFIG = {
  SPREADSHEET_ID: 'YOUR_SPREADSHEET_ID',
  SHEET_RAW: 'raw_snapshots',
  SHEET_SESSIONS: 'vessel_sessions',
  SHEET_METRICS: 'daily_metrics',
  MAX_WAITING_SPEED_KNOTS: 1.5,
  // Catat juga kapal dengan ship_type = 0 (ShipStaticData belum diterima dalam jendela capture)
  INCLUDE_UNKNOWN_TYPE: true
};

const NON_CARGO_NAME_PATTERNS = [
  /(?:^|[\s/(-])TB(?:[\s.-]|$)/i,
  /(?:^|[\s._/-])TUG(?:BOAT)?(?:$|[\s._/\d-])/i,
  /\bIDN\s+WARSHIP\b/i,
  /\bWARSHIP\b/i,
  /^KRI[\s.-]/i,
  /(?:^|\s)KN[\s.-]/i,
  /\bKM\.?\s*KIRANA\b/i,
  /\bDHARMA\s+KENCANA\b/i,
  /\bDHARMA\s+FERRY\b/i,
  /\bSABUK\s+NUSANTARA\b/i,
  /^KMP[\s.-]/i,
  /\bFERRY\b/i,
  /\b(?:PATROL|PATROLI|PILOT\s+BOAT|BASARNAS|BAKAMLA|POLAIR|KPLP)\b/i
];

function isExcludedNonCargoName_(name) {
  const text = String(name || '').trim();
  if (!text) return false;
  return NON_CARGO_NAME_PATTERNS.some(function (pattern) {
    return pattern.test(text);
  });
}

// 4 Pelabuhan Tersibuk Indonesia: Tanjung Perak (IDSUB), Tanjung Priok (IDJKT), Belawan (IDBLW), Makassar (IDMAK)
const PORTS = {
  IDSUB: {
    code: 'IDSUB',
    name: 'Tanjung Perak',
    bbox: { minLat: -7.23, maxLat: -7.12, minLon: 112.65, maxLon: 112.77 },
    ANCHORAGE: [
      [112.6700, -7.1300],
      [112.6950, -7.1300],
      [112.7050, -7.1680],
      [112.7550, -7.1740],
      [112.7550, -7.1865],
      [112.6700, -7.1865]
    ],
    BERTH: [
      [112.6600, -7.1880],
      [112.7480, -7.1880],
      [112.7480, -7.2150],
      [112.6600, -7.2150]
    ]
  },
  IDJKT: {
    code: 'IDJKT',
    name: 'Tanjung Priok',
    bbox: { minLat: -6.125, maxLat: -6.00, minLon: 106.825, maxLon: 106.955 },
    ANCHORAGE: [
      [106.8350, -6.0100],
      [106.9450, -6.0100],
      [106.9450, -6.0680],
      [106.8350, -6.0680]
    ],
    BERTH: [
      [106.8680, -6.0700],
      [106.9350, -6.0700],
      [106.9350, -6.1150],
      [106.8680, -6.1150]
    ]
  },
  IDBLW: {
    code: 'IDBLW',
    name: 'Belawan',
    bbox: { minLat: 3.755, maxLat: 3.955, minLon: 98.660, maxLon: 98.805 },
    ANCHORAGE: [
      [98.7150, 3.8150],
      [98.7950, 3.8150],
      [98.7950, 3.9450],
      [98.7150, 3.9450]
    ],
    BERTH: [
      [98.6700, 3.7650],
      [98.7200, 3.7650],
      [98.7200, 3.7980],
      [98.6700, 3.7980]
    ]
  },
  IDMAK: {
    code: 'IDMAK',
    name: 'Makassar',
    bbox: { minLat: -5.155, maxLat: -5.065, minLon: 119.340, maxLon: 119.435 },
    ANCHORAGE: [
      [119.3480, -5.0750],
      [119.3940, -5.0750],
      [119.3940, -5.1450],
      [119.3480, -5.1450]
    ],
    BERTH: [
      [119.3980, -5.0850],
      [119.4250, -5.0850],
      [119.4250, -5.1350],
      [119.3980, -5.1350]
    ]
  }
};

const PORT_ORDER = ['IDJKT', 'IDSUB', 'IDBLW', 'IDMAK'];

const SHEET_HEADERS = {
  raw_snapshots: [
    'timestamp',
    'mmsi',
    'vessel_name',
    'ship_type',
    'lat',
    'lon',
    'speed_knots',
    'zone',
    'port_code'
  ],
  vessel_sessions: [
    'session_id',
    'mmsi',
    'vessel_name',
    'ship_type',
    'anchorage_enter_at',
    'berth_enter_at',
    'departed_at',
    'anchorage_waiting_hours',
    'berth_dwell_hours',
    'status',
    'port_code'
  ],
  daily_metrics: [
    'date',
    'ships_waiting',
    'ships_at_berth',
    'congestion_index',
    'latest_snapshot_at',
    'avg_waiting_hours',
    'port_code',
    'wind_speed_kmh',
    'precipitation_mm',
    'wave_height_m'
  ]
};

function getSpreadsheet_() {
  const active = SpreadsheetApp.getActiveSpreadsheet();
  if (active) return active;

  const propId = String(
    PropertiesService.getScriptProperties().getProperty('SPREADSHEET_ID') || ''
  ).trim();
  if (propId) {
    return SpreadsheetApp.openById(propId);
  }

  const cfgId = String(CONFIG.SPREADSHEET_ID || '').trim();
  if (cfgId && cfgId !== 'YOUR_SPREADSHEET_ID') {
    return SpreadsheetApp.openById(cfgId);
  }

  throw new Error(
    'SPREADSHEET_ID belum diset. Set di Project Settings -> Script Properties atau jalankan sebagai container-bound script.'
  );
}

/**
 * Jalankan sekali untuk memastikan semua tab & kolom port_code tersedia.
 */
function setupSheets() {
  const ss = getSpreadsheet_();
  Object.keys(SHEET_HEADERS).forEach(function (sheetName) {
    let sheet = ss.getSheetByName(sheetName);
    if (!sheet) {
      sheet = ss.insertSheet(sheetName);
    }
    const headers = SHEET_HEADERS[sheetName];
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
    sheet.getRange(1, 1, 1, headers.length).setFontWeight('bold');
    sheet.setFrozenRows(1);
  });
  Logger.log('Setup 3 sheet multi-port selesai.');
}

/**
 * Endpoint HTTP POST untuk menerima snapshot kapal multi-pelabuhan dari GitHub Actions collector.
 */
function doPost(e) {
  try {
    const rawBody = e && e.postData && e.postData.contents ? e.postData.contents : '{}';
    const payload = JSON.parse(rawBody);

    const expectedSecret = String(
      PropertiesService.getScriptProperties().getProperty('INGEST_SECRET') || ''
    ).trim();
    if (!expectedSecret) {
      return jsonResponse_({
        ok: false,
        error: 'Server misconfigured: INGEST_SECRET is not set in Script Properties'
      });
    }
    if (!payload || typeof payload.secret !== 'string' || payload.secret !== expectedSecret) {
      return jsonResponse_({ ok: false, error: 'Unauthorized' });
    }

    const vessels = Array.isArray(payload.vessels) ? payload.vessels : [];
    const timestamp = payload.timestamp || new Date().toISOString();
    const result = ingestVessels_(vessels, timestamp);

    return jsonResponse_({
      ok: true,
      received: vessels.length,
      recorded: result.recorded,
      ports_recorded: result.byPort,
      timestamp: timestamp
    });
  } catch (err) {
    return jsonResponse_({
      ok: false,
      error: err && err.message ? err.message : String(err)
    });
  }
}

function ingestVessels_(vessels, timestamp) {
  const ss = getSpreadsheet_();
  const sheet = ss.getSheetByName(CONFIG.SHEET_RAW);
  if (!sheet) {
    throw new Error('Sheet raw_snapshots tidak ditemukan. Jalankan setupSheets() terlebih dahulu.');
  }

  const seenKey = {};
  const rows = [];
  const byPort = {};

  vessels.forEach(function (v) {
    if (!v) return;
    const mmsi = String(v.mmsi || '').trim();
    if (!mmsi) return;

    const lat = Number(v.lat);
    const lon = Number(v.lon);
    if (!isFinite(lat) || !isFinite(lon)) return;

    const rawSpeed = v.speed !== undefined && v.speed !== null ? v.speed : v.sog;
    const speed = isFinite(Number(rawSpeed)) ? Number(rawSpeed) : 0;

    const parsedType = Number(v.type);
    const shipType = isFinite(parsedType) ? parsedType : 0;
    const isCargo = shipType >= 70 && shipType <= 79;
    const isUnknown = shipType === 0 && CONFIG.INCLUDE_UNKNOWN_TYPE;
    if (!isCargo && !isUnknown) return;

    const vesselName = String(v.name || ('MMSI ' + mmsi)).trim();
    if (isExcludedNonCargoName_(vesselName)) return;

    const detected = detectPortAndZone_(lon, lat, speed, v.port_code);
    if (!detected || detected.zone === 'OUTSIDE') return;

    const dedupeKey = detected.portCode + '_' + mmsi;
    if (seenKey[dedupeKey]) return;
    seenKey[dedupeKey] = true;

    byPort[detected.portCode] = (byPort[detected.portCode] || 0) + 1;
    rows.push([
      timestamp,
      mmsi,
      vesselName,
      shipType,
      lat,
      lon,
      speed,
      detected.zone,
      detected.portCode
    ]);
  });

  if (rows.length > 0) {
    sheet.getRange(sheet.getLastRow() + 1, 1, rows.length, rows[0].length).setValues(rows);
  }

  if (typeof updateDailyMetrics === 'function') {
    try {
      updateDailyMetrics();
    } catch (metricErr) {
      Logger.log('updateDailyMetrics error: ' + metricErr);
    }
  }

  Logger.log('Berhasil mencatat ' + rows.length + ' kapal: ' + JSON.stringify(byPort));
  return { recorded: rows.length, byPort: byPort };
}

function isInBox_(lat, lon, bbox) {
  return (
    lat >= bbox.minLat &&
    lat <= bbox.maxLat &&
    lon >= bbox.minLon &&
    lon <= bbox.maxLon
  );
}

function detectPortAndZone_(lon, lat, speed, hintPortCode) {
  let port = hintPortCode && PORTS[hintPortCode] && isInBox_(lat, lon, PORTS[hintPortCode].bbox)
    ? PORTS[hintPortCode]
    : null;

  if (!port) {
    for (let i = 0; i < PORT_ORDER.length; i++) {
      const candidate = PORTS[PORT_ORDER[i]];
      if (isInBox_(lat, lon, candidate.bbox)) {
        port = candidate;
        break;
      }
    }
  }
  if (!port) return null;

  if (speed > CONFIG.MAX_WAITING_SPEED_KNOTS) {
    return { portCode: port.code, zone: 'TRANSIT' };
  }
  if (isPointInPolygon([lon, lat], port.BERTH)) {
    return { portCode: port.code, zone: 'BERTH' };
  }
  if (isPointInPolygon([lon, lat], port.ANCHORAGE)) {
    return { portCode: port.code, zone: 'ANCHORAGE' };
  }
  return { portCode: port.code, zone: 'OUTSIDE' };
}

function testDoPost() {
  const samplePayload = {
    timestamp: new Date().toISOString(),
    secret: PropertiesService.getScriptProperties().getProperty('INGEST_SECRET') || '',
    ports: PORT_ORDER,
    vessels: [
      { mmsi: '525001111', name: 'TEST PERAK ANCHOR', type: 70, lat: -7.175, lon: 112.72, speed: 0.2 },
      { mmsi: '525003333', name: 'TEST PRIOK BERTH', type: 71, lat: -6.095, lon: 106.89, speed: 0.0 },
      { mmsi: '525004444', name: 'TEST BELAWAN ANCHOR', type: 70, lat: 3.88, lon: 98.75, speed: 0.1 },
      { mmsi: '525005555', name: 'TEST MAKASSAR BERTH', type: 70, lat: -5.11, lon: 119.41, speed: 0.0 }
    ]
  };
  const result = doPost({ postData: { contents: JSON.stringify(samplePayload) } });
  Logger.log(result.getContent());
}

function jsonResponse_(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function isPointInPolygon(point, polygon) {
  const x = point[0], y = point[1];
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const xi = polygon[i][0], yi = polygon[i][1];
    const xj = polygon[j][0], yj = polygon[j][1];
    const intersect = ((yi > y) !== (yj > y)) &&
      (x < (xj - xi) * (y - yi) / (yj - yi) + xi);
    if (intersect) inside = !inside;
  }
  return inside;
}

const GITHUB_WORKFLOW_DISPATCH_URL =
  'https://api.github.com/repos/hnippp/id-port-congestion-tracker/actions/workflows/collect-ais.yml/dispatches';

/**
 * Memicu GitHub Actions workflow_dispatch secara terjadwal dari Google Apps Script
 * agar pengambilan data AIS tetap berjalan tepat waktu tiap 30 menit.
 * Membutuhkan Script Property: GITHUB_PAT (token GitHub dengan scope repo/workflow).
 */
function triggerGithubCollector() {
  const token = PropertiesService.getScriptProperties().getProperty('GITHUB_PAT');
  if (!token) {
    Logger.log('GITHUB_PAT belum diset di Project Settings -> Script Properties.');
    return;
  }

  const response = UrlFetchApp.fetch(GITHUB_WORKFLOW_DISPATCH_URL, {
    method: 'post',
    contentType: 'application/json',
    headers: {
      Authorization: 'Bearer ' + token,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28'
    },
    payload: JSON.stringify({ ref: 'main' }),
    muteHttpExceptions: true
  });

  const code = response.getResponseCode();
  Logger.log('GitHub workflow_dispatch HTTP ' + code + ' ' + (code === 204 ? '(OK)' : response.getContentText()));
}

/**
 * Jalankan sekali dari editor Apps Script untuk memasang Time-driven Trigger setiap 30 menit.
 */
function installCollectorTrigger() {
  const triggers = ScriptApp.getProjectTriggers();
  triggers.forEach(function (t) {
    if (t.getHandlerFunction() === 'triggerGithubCollector') {
      ScriptApp.deleteTrigger(t);
    }
  });
  ScriptApp.newTrigger('triggerGithubCollector')
    .timeBased()
    .everyMinutes(30)
    .create();
  Logger.log('Time-driven trigger triggerGithubCollector (setiap 30 menit) aktif.');
}

