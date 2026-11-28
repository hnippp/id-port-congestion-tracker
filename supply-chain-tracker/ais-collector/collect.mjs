import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import WebSocket from 'ws';

const AISSTREAM_URL = 'wss://stream.aisstream.io/v0/stream';
export const DEFAULT_CAPTURE_SECONDS = 225;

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
  /\b(?:PATROL|PATROLI|PILOT\s+BOAT|BASARNAS|BAKAMLA|POLAIR|KPLP)\b/i,
];

export const PORT_BBOXES = Object.freeze([
  { code: 'IDJKT', name: 'Tanjung Priok', bbox: [[-6.125, 106.825], [-6.0, 106.955]] },
  { code: 'IDSUB', name: 'Tanjung Perak', bbox: [[-7.23, 112.65], [-7.12, 112.77]] },
  { code: 'IDBLW', name: 'Belawan', bbox: [[3.755, 98.66], [3.955, 98.805]] },
  { code: 'IDMAK', name: 'Makassar', bbox: [[-5.155, 119.34], [-5.065, 119.435]] },
]);

const MESSAGE_TYPES = [
  'PositionReport',
  'StandardClassBPositionReport',
  'ExtendedClassBPositionReport',
  'ShipStaticData',
  'StaticDataReport',
];

function stringValue(value) {
  if (value === undefined || value === null) return '';
  return String(value).trim();
}

function finiteNumber(value) {
  if (value === null || value === undefined || value === '') return null;
  const num = Number(value);
  return Number.isFinite(num) ? num : null;
}

function staticCode(value) {
  const num = finiteNumber(value);
  return Number.isInteger(num) && num > 0 ? String(num) : '';
}

function normalizedSog(value) {
  const speed = finiteNumber(value);
  return speed !== null && speed >= 0 && speed < 102.3 ? speed : null;
}

function normalizedCog(value) {
  const course = finiteNumber(value);
  return course !== null && course >= 0 && course < 360 ? course : null;
}

function normalizedHeading(value) {
  const heading = finiteNumber(value);
  return heading !== null && heading >= 0 && heading <= 360 ? heading : null;
}

function normalizeTimestamp(value) {
  const text = stringValue(value);
  if (!text) return new Date().toISOString();
  const normalized = text.replace(' +0000 UTC', 'Z').replace(' UTC', 'Z');
  const date = new Date(normalized);
  return Number.isNaN(date.getTime()) ? new Date().toISOString() : date.toISOString();
}

export function detectPortCode(lat, lon) {
  for (const port of PORT_BBOXES) {
    const [[minLat, minLon], [maxLat, maxLon]] = port.bbox;
    if (lat >= minLat && lat <= maxLat && lon >= minLon && lon <= maxLon) {
      return port.code;
    }
  }
  return '';
}

export function createCollectorState() {
  return {
    vessels: new Map(),
    statics: new Map(),
  };
}

export function ingestEnvelope(state, envelope) {
  if (!envelope || typeof envelope !== 'object' || envelope.error || envelope.Error) {
    return false;
  }

  const messageType = envelope.MessageType;
  const message = envelope.Message?.[messageType] || {};
  const metadata = envelope.MetaData || envelope.Metadata || {};
  const mmsi = stringValue(
    metadata.MMSI ?? message.UserID ?? message.UserId ?? message.Mmsi,
  );
  if (!mmsi) return false;

  if (messageType === 'ShipStaticData' || messageType === 'StaticDataReport') {
    const prev = state.statics.get(mmsi) || {};
    const live = state.vessels.get(mmsi);
    const liveName = live?.name === `MMSI ${mmsi}` ? '' : live?.name;
    const fields =
      messageType === 'StaticDataReport'
        ? {
            Name: message.ReportA?.Valid === false ? undefined : message.ReportA?.Name,
            Type: message.ReportB?.Valid === false ? undefined : message.ReportB?.ShipType,
          }
        : message;

    const staticData = {
      name:
        stringValue(fields.Name ?? fields.ShipName) ||
        liveName ||
        prev.name ||
        stringValue(metadata.ShipName),
      type:
        staticCode(fields.Type ?? fields.ShipType) ||
        staticCode(live?.type) ||
        staticCode(prev.type) ||
        '',
      destination:
        stringValue(fields.Destination) || live?.destination || prev.destination || '',
      imo:
        staticCode(fields.ImoNumber ?? fields.IMO) ||
        staticCode(live?.imo) ||
        staticCode(prev.imo) ||
        '',
    };
    state.statics.set(mmsi, staticData);

    if (live) {
      if (staticData.name) live.name = staticData.name;
      if (staticData.type) live.type = staticData.type;
      if (staticData.destination) live.destination = staticData.destination;
      if (staticData.imo) live.imo = staticData.imo;
      return true;
    }
  }

  const lat = finiteNumber(metadata.latitude ?? metadata.Latitude ?? message.Latitude);
  const lon = finiteNumber(metadata.longitude ?? metadata.Longitude ?? message.Longitude);
  if (lat === null || lon === null) return false;

  const portCode = detectPortCode(lat, lon);
  if (!portCode) return false;

  const staticData = state.statics.get(mmsi) || {};
  const speed = normalizedSog(message.Sog ?? message.SOG);
  const name =
    stringValue(
      metadata.ShipName ??
        message.Name ??
        message.ShipName ??
        message.ReportA?.Name ??
        staticData.name,
    ) || `MMSI ${mmsi}`;
  const type =
    staticCode(message.Type ?? message.ShipType ?? message.ReportB?.ShipType ?? staticData.type) ||
    '0';

  state.vessels.set(mmsi, {
    mmsi,
    port_code: portCode,
    name,
    type,
    imo: stringValue(message.ImoNumber ?? message.IMO ?? staticData.imo),
    destination: stringValue(message.Destination ?? staticData.destination),
    lat,
    lon,
    speed,
    sog: speed,
    course: normalizedCog(message.Cog ?? message.COG),
    heading: normalizedHeading(message.TrueHeading ?? message.Heading),
    last_position_UTC: normalizeTimestamp(metadata.time_utc ?? metadata.TimeUtc),
  });
  return true;
}

export function isExcludedNonCargoName(name) {
  const text = stringValue(name);
  if (!text) return false;
  return NON_CARGO_NAME_PATTERNS.some((pattern) => pattern.test(text));
}

export function isEligibleCargoVessel(vessel) {
  if (!vessel) return false;
  const shipType = finiteNumber(vessel.type);
  if (shipType !== null && shipType > 0 && (shipType < 70 || shipType > 79)) {
    return false;
  }
  return !isExcludedNonCargoName(vessel.name);
}

export function buildPayload(state, timestamp = new Date().toISOString(), secret = '') {
  const payload = {
    timestamp,
    ports: PORT_BBOXES.map((p) => p.code),
    vessels: Array.from(state.vessels.values()).filter(isEligibleCargoVessel),
  };
  if (secret) payload.secret = secret;
  return payload;
}

function connectSingleAisWindow(apiKey, state, remainingMs) {
  return new Promise((resolveAttempt, rejectAttempt) => {
    let settled = false;
    let apiError = null;
    const ws = new WebSocket(AISSTREAM_URL);

    const finish = (err = null, reason = 'closed') => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        ws.close();
      } catch {}
      if (err) rejectAttempt(err);
      else resolveAttempt(reason);
    };

    const timer = setTimeout(() => finish(null, 'deadline'), remainingMs);

    ws.on('open', () => {
      ws.send(
        JSON.stringify({
          APIKey: apiKey,
          BoundingBoxes: PORT_BBOXES.map((p) => p.bbox),
          FilterMessageTypes: MESSAGE_TYPES,
        }),
      );
    });

    ws.on('message', (raw) => {
      try {
        const envelope = JSON.parse(raw.toString('utf8'));
        if (envelope?.error || envelope?.Error) {
          apiError = new Error(String(envelope.error || envelope.Error));
          apiError.fatal = true;
          finish(apiError);
          return;
        }
        ingestEnvelope(state, envelope);
      } catch (err) {
        console.warn('[ais-collector] Failed to parse message:', err?.message || err);
      }
    });

    ws.on('error', (err) => finish(err));
    ws.on('close', () => finish(null, 'closed'));
  });
}

async function captureFromAisStream(apiKey, captureSeconds) {
  const state = createCollectorState();
  const durationMs = Math.max(5, captureSeconds) * 1000;
  const deadline = Date.now() + durationMs;
  const maxReconnects = 5;
  let reconnects = 0;

  while (Date.now() < deadline) {
    const remainingMs = deadline - Date.now();
    if (remainingMs <= 0) break;

    try {
      const reason = await connectSingleAisWindow(apiKey, state, remainingMs);
      if (reason === 'deadline' || Date.now() >= deadline) break;
      reconnects += 1;
      if (reconnects > maxReconnects) break;
      console.warn(
        `[ais-collector] WebSocket closed early; reconnecting (${reconnects}/${maxReconnects})...`,
      );
    } catch (err) {
      if (err?.fatal) throw err;
      reconnects += 1;
      if (reconnects > maxReconnects || Date.now() >= deadline) throw err;
      console.warn(
        `[ais-collector] WebSocket error (${err?.message || err}); reconnecting (${reconnects}/${maxReconnects})...`,
      );
    }

    const backoffMs = Math.min(2000, Math.max(0, deadline - Date.now()));
    if (backoffMs > 0) {
      await new Promise((r) => setTimeout(r, backoffMs));
    }
  }

  return state;
}

async function main() {
  const apiKey = stringValue(process.env.AISSTREAM_API_KEY);
  const gasUrl = stringValue(process.env.GAS_WEBHOOK_URL || process.env.GAS_WEBAPP_URL);
  const secret = stringValue(process.env.INGEST_SECRET);
  const parsedCapture = Number(process.env.CAPTURE_SECONDS || DEFAULT_CAPTURE_SECONDS);
  const captureSeconds = Number.isFinite(parsedCapture) ? parsedCapture : DEFAULT_CAPTURE_SECONDS;
  const dryRun = process.env.DRY_RUN === '1';

  if (!apiKey) throw new Error('AISSTREAM_API_KEY is required');
  if (!dryRun && !gasUrl) throw new Error('GAS_WEBHOOK_URL is required unless DRY_RUN=1');
  if (!dryRun && !secret) throw new Error('INGEST_SECRET is required unless DRY_RUN=1');

  console.log(
    `[ais-collector] Capturing AISStream.io for ${captureSeconds}s across ${PORT_BBOXES.map((p) => p.code).join(', ')}...`,
  );
  const state = await captureFromAisStream(apiKey, captureSeconds);
  const payload = buildPayload(state, new Date().toISOString(), secret);
  console.log(`[ais-collector] Captured ${payload.vessels.length} unique vessels.`);

  if (dryRun) {
    console.log(JSON.stringify(payload, null, 2));
    return;
  }

  const response = await fetch(gasUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    redirect: 'follow',
  });
  const text = await response.text();
  if (!response.ok) {
    throw new Error(`GAS Web App POST failed (${response.status}): ${text}`);
  }
  console.log(`[ais-collector] GAS response (${response.status}): ${text}`);
}

const isEntrypoint =
  process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;

if (isEntrypoint) {
  main().catch((err) => {
    console.error('[ais-collector] Fatal error:', err?.message || err);
    process.exit(1);
  });
}
