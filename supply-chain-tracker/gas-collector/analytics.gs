const SESSION_GRACE_PERIOD_MS = 3 * 60 * 60 * 1000;

const ANALYTICS_NON_CARGO_FALLBACK_PATTERNS = [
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

function isNonCargoRecord_(name, shipType) {
  const parsedType = Number(shipType);
  if (isFinite(parsedType) && parsedType > 0 && (parsedType < 70 || parsedType > 79)) {
    return true;
  }
  if (typeof isExcludedNonCargoName_ === 'function') {
    return isExcludedNonCargoName_(name);
  }
  const text = String(name || '').trim();
  if (!text) return false;
  return ANALYTICS_NON_CARGO_FALLBACK_PATTERNS.some(function (pattern) {
    return pattern.test(text);
  });
}

function roundHours_(ms) {
  if (!isFinite(ms) || ms <= 0) return 0;
  return Math.round((ms / 3600000) * 100) / 100;
}

function toIsoStringSafe_(value) {
  if (value instanceof Date) return value.toISOString();
  const parsed = Date.parse(String(value || ''));
  return isFinite(parsed) ? new Date(parsed).toISOString() : '';
}

function toMsSafe_(value) {
  if (value instanceof Date) return value.getTime();
  const parsed = Date.parse(String(value || ''));
  return isFinite(parsed) ? parsed : NaN;
}

/**
 * Menghitung sesi kunjungan kapal per pelabuhan (port_code + mmsi) dari raw_snapshots.
 */
function computeVesselSessions_(rawData) {
  if (!Array.isArray(rawData) || rawData.length <= 1) {
    return { sessions: [], byPort: {}, latestTimestampIso: '' };
  }

  let globalLatestMs = NaN;
  const latestTsByPort = {};
  const records = [];
  for (let i = 1; i < rawData.length; i++) {
    const row = rawData[i];
    if (!row) continue;
    const tsMs = toMsSafe_(row[0]);
    const mmsi = String(row[1] || '').trim();
    const zone = String(row[7] || '').trim().toUpperCase();
    const portCode = String(row[8] || 'IDSUB').trim().toUpperCase() || 'IDSUB';
    if (!isFinite(tsMs) || !mmsi) continue;

    if (!isFinite(globalLatestMs) || tsMs > globalLatestMs) {
      globalLatestMs = tsMs;
    }
    if (!latestTsByPort[portCode] || tsMs > latestTsByPort[portCode]) {
      latestTsByPort[portCode] = tsMs;
    }

    const vesselName = String(row[2] || ('MMSI ' + mmsi));
    const shipType = Number(row[3]) || 0;
    if (isNonCargoRecord_(vesselName, shipType)) continue;

    records.push({
      tsMs: tsMs,
      tsIso: toIsoStringSafe_(row[0]) || new Date(tsMs).toISOString(),
      mmsi: mmsi,
      name: vesselName,
      shipType: shipType,
      zone: zone,
      portCode: portCode
    });
  }

  const latestTimestampIso = isFinite(globalLatestMs) ? new Date(globalLatestMs).toISOString() : '';

  if (records.length === 0) {
    const emptyByPort = {};
    Object.keys(latestTsByPort).forEach(function (code) {
      emptyByPort[code] = {
        shipsWaiting: 0,
        shipsAtBerth: 0,
        avgWaitingHours: 0,
        top5LongestWaiting: []
      };
    });
    return { sessions: [], byPort: emptyByPort, latestTimestampIso: latestTimestampIso };
  }

  records.sort(function (a, b) {
    return a.tsMs - b.tsMs;
  });

  const activeByKey = {};
  const allSessions = [];

  records.forEach(function (rec) {
    const key = rec.portCode + '_' + rec.mmsi;
    let session = activeByKey[key];

    if (session && rec.tsMs - session.lastPortZoneMs >= SESSION_GRACE_PERIOD_MS) {
      finalizeClosedSession_(session);
      activeByKey[key] = null;
      session = null;
    }

    if (rec.zone === 'ANCHORAGE') {
      if (session && session.status === 'AT_BERTH') {
        finalizeClosedSession_(session);
        activeByKey[key] = null;
        session = null;
      }

      if (!session || session.status === 'COMPLETED') {
        session = {
          sessionId: rec.portCode + '_' + rec.mmsi + '_' + Math.floor(rec.tsMs / 1000),
          portCode: rec.portCode,
          mmsi: rec.mmsi,
          name: rec.name,
          shipType: rec.shipType,
          anchorageEnterMs: rec.tsMs,
          anchorageEnterAt: rec.tsIso,
          berthEnterMs: null,
          berthEnterAt: '',
          departedAt: '',
          anchorageWaitingHours: 0,
          berthDwellHours: 0,
          lastPortZoneMs: rec.tsMs,
          lastPortZoneIso: rec.tsIso,
          lastSeenMs: rec.tsMs,
          lastSeenIso: rec.tsIso,
          status: 'WAITING'
        };
        activeByKey[key] = session;
        allSessions.push(session);
      } else {
        if (rec.name && rec.name !== ('MMSI ' + rec.mmsi)) session.name = rec.name;
        if (rec.shipType > 0) session.shipType = rec.shipType;
        session.lastPortZoneMs = rec.tsMs;
        session.lastPortZoneIso = rec.tsIso;
        session.lastSeenMs = rec.tsMs;
        session.lastSeenIso = rec.tsIso;
      }
      return;
    }

    if (rec.zone === 'BERTH') {
      if (!session || session.status === 'COMPLETED') {
        session = {
          sessionId: rec.portCode + '_' + rec.mmsi + '_' + Math.floor(rec.tsMs / 1000),
          portCode: rec.portCode,
          mmsi: rec.mmsi,
          name: rec.name,
          shipType: rec.shipType,
          anchorageEnterMs: null,
          anchorageEnterAt: '',
          berthEnterMs: rec.tsMs,
          berthEnterAt: rec.tsIso,
          departedAt: '',
          anchorageWaitingHours: 0,
          berthDwellHours: 0,
          lastPortZoneMs: rec.tsMs,
          lastPortZoneIso: rec.tsIso,
          lastSeenMs: rec.tsMs,
          lastSeenIso: rec.tsIso,
          status: 'AT_BERTH'
        };
        activeByKey[key] = session;
        allSessions.push(session);
      } else if (session.status === 'WAITING') {
        session.status = 'AT_BERTH';
        session.berthEnterMs = rec.tsMs;
        session.berthEnterAt = rec.tsIso;
        session.anchorageWaitingHours = roundHours_(rec.tsMs - session.anchorageEnterMs);
        if (rec.name && rec.name !== ('MMSI ' + rec.mmsi)) session.name = rec.name;
        if (rec.shipType > 0) session.shipType = rec.shipType;
        session.lastPortZoneMs = rec.tsMs;
        session.lastPortZoneIso = rec.tsIso;
        session.lastSeenMs = rec.tsMs;
        session.lastSeenIso = rec.tsIso;
      } else {
        if (rec.name && rec.name !== ('MMSI ' + rec.mmsi)) session.name = rec.name;
        if (rec.shipType > 0) session.shipType = rec.shipType;
        session.lastPortZoneMs = rec.tsMs;
        session.lastPortZoneIso = rec.tsIso;
        session.lastSeenMs = rec.tsMs;
        session.lastSeenIso = rec.tsIso;
      }
      return;
    }

    if (session && session.status !== 'COMPLETED') {
      if (rec.name && rec.name !== ('MMSI ' + rec.mmsi)) session.name = rec.name;
      if (rec.shipType > 0) session.shipType = rec.shipType;
      session.lastSeenMs = rec.tsMs;
      session.lastSeenIso = rec.tsIso;
    }
  });

  allSessions.forEach(function (session) {
    if (session.status === 'COMPLETED') return;
    const portLatestMs = isFinite(globalLatestMs)
      ? globalLatestMs
      : (latestTsByPort[session.portCode] || session.lastSeenMs);
    if (portLatestMs - session.lastPortZoneMs >= SESSION_GRACE_PERIOD_MS) {
      finalizeClosedSession_(session);
      return;
    }
    if (session.status === 'WAITING' && isFinite(session.anchorageEnterMs)) {
      session.anchorageWaitingHours = roundHours_(portLatestMs - session.anchorageEnterMs);
    } else if (session.status === 'AT_BERTH' && isFinite(session.berthEnterMs)) {
      session.berthDwellHours = roundHours_(portLatestMs - session.berthEnterMs);
    }
  });

  const byPort = {};
  const portCodes = Object.keys(latestTsByPort);
  portCodes.forEach(function (code) {
    const portSessions = allSessions.filter(function (s) {
      return s.portCode === code;
    });
    const waitingSet = {};
    const berthSet = {};
    portSessions.forEach(function (s) {
      if (s.status === 'WAITING') waitingSet[s.mmsi] = true;
      else if (s.status === 'AT_BERTH') berthSet[s.mmsi] = true;
    });

    const portAnchorage = portSessions.filter(function (s) {
      return Boolean(s.anchorageEnterAt);
    });
    const totalWait = portAnchorage.reduce(function (sum, s) {
      return sum + s.anchorageWaitingHours;
    }, 0);
    const avgWaitingHours = portAnchorage.length > 0
      ? Math.round((totalWait / portAnchorage.length) * 100) / 100
      : 0;
    const activeWaiting = portAnchorage.filter(function (s) { return s.status === 'WAITING'; });
    const pool = activeWaiting.length > 0 ? activeWaiting : portAnchorage;
    const top5 = pool
      .slice()
      .sort(function (a, b) { return b.anchorageWaitingHours - a.anchorageWaitingHours; })
      .slice(0, 5)
      .map(function (s) {
        return {
          mmsi: s.mmsi,
          name: s.name,
          ship_type: s.shipType,
          anchorage_enter_at: s.anchorageEnterAt,
          berth_enter_at: s.berthEnterAt || null,
          anchorage_waiting_hours: s.anchorageWaitingHours,
          status: s.status,
          port_code: s.portCode
        };
      });
    byPort[code] = {
      shipsWaiting: Object.keys(waitingSet).length,
      shipsAtBerth: Object.keys(berthSet).length,
      avgWaitingHours: avgWaitingHours,
      top5LongestWaiting: top5
    };
  });

  return {
    sessions: allSessions,
    byPort: byPort,
    latestTimestampIso: latestTimestampIso
  };
}

function finalizeClosedSession_(session) {
  const endMs = isFinite(session.lastPortZoneMs) ? session.lastPortZoneMs : session.lastSeenMs;
  if (session.status === 'WAITING' && isFinite(session.anchorageEnterMs)) {
    session.anchorageWaitingHours = roundHours_(endMs - session.anchorageEnterMs);
  } else if (session.status === 'AT_BERTH' && isFinite(session.berthEnterMs)) {
    session.berthDwellHours = roundHours_(endMs - session.berthEnterMs);
  }
  session.departedAt = session.lastSeenIso || session.lastPortZoneIso;
  session.status = 'COMPLETED';
}

function updateVesselSessions_(ss, rawData) {
  const stats = computeVesselSessions_(rawData);
  const sessionSheet = ss.getSheetByName('vessel_sessions');
  if (!sessionSheet) return stats;

  const lastRow = sessionSheet.getLastRow();
  if (lastRow > 1) {
    sessionSheet.getRange(2, 1, lastRow - 1, 11).clearContent();
  }

  if (stats.sessions.length > 0) {
    const rows = stats.sessions.map(function (s) {
      return [
        s.sessionId,
        s.mmsi,
        s.name,
        s.shipType,
        s.anchorageEnterAt,
        s.berthEnterAt,
        s.departedAt,
        s.anchorageWaitingHours,
        s.berthDwellHours,
        s.status,
        s.portCode
      ];
    });
    sessionSheet.getRange(2, 1, rows.length, 11).setValues(rows);
  }
  return stats;
}

const PORT_WEATHER_FALLBACK_CENTERS = {
  IDJKT: { lat: -6.039, lon: 106.890 },
  IDSUB: { lat: -7.160, lon: 112.700 },
  IDBLW: { lat: 3.880, lon: 98.755 },
  IDMAK: { lat: -5.110, lon: 119.371 }
};

function getPortWeatherCenter_(portCode) {
  const code = String(portCode || 'IDSUB').trim().toUpperCase();
  if (typeof PORTS !== 'undefined' && PORTS[code] && Array.isArray(PORTS[code].ANCHORAGE)) {
    const ring = PORTS[code].ANCHORAGE;
    if (ring.length > 0) {
      let sumLon = 0;
      let sumLat = 0;
      ring.forEach(function (pt) {
        sumLon += Number(pt[0]);
        sumLat += Number(pt[1]);
      });
      const avgLat = Math.round((sumLat / ring.length) * 1000) / 1000;
      const avgLon = Math.round((sumLon / ring.length) * 1000) / 1000;
      if (isFinite(avgLat) && isFinite(avgLon)) {
        return { lat: avgLat, lon: avgLon };
      }
    }
  }
  return PORT_WEATHER_FALLBACK_CENTERS[code] || null;
}

function parseOpenMeteoResponse_(response, fieldNames) {
  const out = {};
  fieldNames.forEach(function (name) { out[name] = ''; });
  if (!response) return out;
  try {
    if (typeof response.getResponseCode === 'function' && response.getResponseCode() !== 200) {
      return out;
    }
    const json = JSON.parse(response.getContentText());
    const current = json && json.current ? json.current : null;
    if (!current) return out;
    fieldNames.forEach(function (name) {
      const val = current[name];
      if (val !== null && val !== undefined && val !== '' && isFinite(Number(val))) {
        out[name] = Math.round(Number(val) * 100) / 100;
      }
    });
  } catch (err) {
    Logger.log('Open-Meteo parse fallback: ' + err);
  }
  return out;
}

/**
 * Mengambil data cuaca (Open-Meteo Weather & Marine) 1 kali per port_code per eksekusi.
 * Menggunakan UrlFetchApp.fetchAll paralel agar eksekusi untuk 4 pelabuhan tetap < 5 detik.
 */
function fetchPortWeatherBatch_(portCodes) {
  const weatherByPort = {};
  const uniqueCodes = [];
  (portCodes || []).forEach(function (code) {
    const norm = String(code || '').trim().toUpperCase();
    if (norm && uniqueCodes.indexOf(norm) === -1) {
      uniqueCodes.push(norm);
      weatherByPort[norm] = { wind_speed_kmh: '', precipitation_mm: '', wave_height_m: '' };
    }
  });

  if (uniqueCodes.length === 0 || typeof UrlFetchApp === 'undefined') {
    return weatherByPort;
  }

  const requestMeta = [];
  const requests = [];
  uniqueCodes.forEach(function (code) {
    const center = getPortWeatherCenter_(code);
    if (!center) return;
    requestMeta.push({ code: code, kind: 'weather' });
    requests.push({
      url: 'https://api.open-meteo.com/v1/forecast?latitude=' + center.lat +
        '&longitude=' + center.lon +
        '&current=wind_speed_10m,precipitation&wind_speed_unit=kmh',
      muteHttpExceptions: true
    });
    requestMeta.push({ code: code, kind: 'marine' });
    requests.push({
      url: 'https://marine-api.open-meteo.com/v1/marine?latitude=' + center.lat +
        '&longitude=' + center.lon +
        '&current=wave_height',
      muteHttpExceptions: true
    });
  });

  if (requests.length === 0) return weatherByPort;

  let responses = [];
  try {
    if (typeof UrlFetchApp.fetchAll === 'function') {
      responses = UrlFetchApp.fetchAll(requests);
    } else {
      responses = requests.map(function (req) {
        try {
          return UrlFetchApp.fetch(req.url, { muteHttpExceptions: true });
        } catch (singleErr) {
          Logger.log('Open-Meteo single fetch error: ' + singleErr);
          return null;
        }
      });
    }
  } catch (batchErr) {
    Logger.log('Open-Meteo fetchAll error: ' + batchErr);
    return weatherByPort;
  }

  for (let i = 0; i < requestMeta.length; i++) {
    const meta = requestMeta[i];
    const resp = responses[i];
    if (meta.kind === 'weather') {
      const parsed = parseOpenMeteoResponse_(resp, ['wind_speed_10m', 'precipitation']);
      weatherByPort[meta.code].wind_speed_kmh = parsed.wind_speed_10m;
      weatherByPort[meta.code].precipitation_mm = parsed.precipitation;
    } else {
      const parsed = parseOpenMeteoResponse_(resp, ['wave_height']);
      weatherByPort[meta.code].wave_height_m = parsed.wave_height;
    }
  }

  return weatherByPort;
}

function updateDailyMetrics() {
  const ss = typeof getSpreadsheet_ === 'function'
    ? getSpreadsheet_()
    : SpreadsheetApp.getActiveSpreadsheet();
  const rawSheet = ss.getSheetByName('raw_snapshots');
  const metricSheet = ss.getSheetByName('daily_metrics');
  if (!rawSheet || !metricSheet) return;

  const rawData = rawSheet.getDataRange().getValues();
  if (rawData.length <= 1) return;

  const sessionStats = updateVesselSessions_(ss, rawData);

  const latestTimestamp = sessionStats.latestTimestampIso ||
    toIsoStringSafe_(rawData[rawData.length - 1][0]) ||
    String(rawData[rawData.length - 1][0]);

  const metricData = metricSheet.getDataRange().getValues().slice(1);
  const today = new Date().toISOString().split('T')[0];

  const portCodesToRecord = Object.keys(sessionStats.byPort || {});
  if (portCodesToRecord.length === 0) return;

  const weatherByPort = fetchPortWeatherBatch_(portCodesToRecord);

  const newRows = [];
  portCodesToRecord.forEach(function (portCode) {
    const portStats = sessionStats.byPort[portCode] || {
      shipsWaiting: 0,
      shipsAtBerth: 0,
      avgWaitingHours: 0
    };
    const shipsWaiting = portStats.shipsWaiting;
    const shipsAtBerth = portStats.shipsAtBerth;

    const recentWaiting = metricData
      .filter(function (r) { return (String(r[6] || 'IDSUB').trim().toUpperCase() || 'IDSUB') === portCode; })
      .slice(-14)
      .map(function (r) { return Number(r[1]) || 0; })
      .filter(function (n) { return n > 0; });

    const baseline = recentWaiting.length > 0
      ? recentWaiting.reduce(function (a, b) { return a + b; }, 0) / recentWaiting.length
      : Math.max(shipsWaiting, 1);

    const congestionIndex = Math.min(100, Math.round((shipsWaiting / baseline) * 50));
    const avgWait = portStats.avgWaitingHours || 0;
    const w = weatherByPort[portCode] || { wind_speed_kmh: '', precipitation_mm: '', wave_height_m: '' };

    newRows.push([
      today,
      shipsWaiting,
      shipsAtBerth,
      congestionIndex,
      latestTimestamp,
      avgWait,
      portCode,
      w.wind_speed_kmh,
      w.precipitation_mm,
      w.wave_height_m
    ]);
  });

  if (newRows.length > 0) {
    metricSheet.getRange(metricSheet.getLastRow() + 1, 1, newRows.length, 10).setValues(newRows);
  }
}
