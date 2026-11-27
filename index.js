'use strict';

// Voluum GET postback -> Adform Server-Side Tracking POST relay.
// Node.js 20+, no external dependencies.

const http = require('http');

const PORT = Number(process.env.PORT) || 3000;
const TRACKING_DOMAIN = (process.env.TRACKING_DOMAIN || '').trim();
const TRACKING_SETUP_ID = (process.env.TRACKING_SETUP_ID || '').trim();
const RELAY_KEY = process.env.RELAY_KEY || '';
const ALLOWED_EVENTS = (process.env.ALLOWED_EVENTS || '')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);
const DRY_RUN = String(process.env.DRY_RUN || '').toLowerCase() === 'true';
const TIMEOUT_MS = 10000;

// A value is missing if empty, an unreplaced token like {externalid},
// or still contains the Adform macro __ADFUID__.
function clean(v) {
  if (v === undefined || v === null) return undefined;
  const s = String(v).trim();
  if (!s) return undefined;
  if (s.startsWith('{') && s.endsWith('}')) return undefined;
  if (s.includes('__ADFUID__')) return undefined;
  return s;
}

function sendJson(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function log(event, cid, clid, status) {
  console.log(
    `${new Date().toISOString()} event=${event || '-'} cid=${cid ? 'y' : 'n'} clid=${clid ? 'y' : 'n'} adform=${status}`
  );
}

function buildPayload(event, q) {
  const cid = clean(q.get('cid'));
  const clid = clean(q.get('clid'));
  const ip = clean(q.get('ip'));
  const ua = clean(q.get('ua'));
  const payoutRaw = clean(q.get('payout'));
  const txid = clean(q.get('txid'));

  const item = { name: event, identity: {} };
  if (cid) item.identity.cookieId = cid;
  if (clid) item.identity.clickId = clid;

  const userContext = {};
  if (ua) userContext.userAgent = ua;
  if (ip) userContext.userIp = ip;
  if (Object.keys(userContext).length) item.userContext = userContext;

  const variables = {};
  if (payoutRaw !== undefined) {
    const n = Number(payoutRaw);
    if (Number.isFinite(n)) variables.sales = n;
  }
  if (txid) variables.orderid = txid;
  if (Object.keys(variables).length) item.variables = variables;

  return [item];
}

async function handlePostback(req, res, url) {
  const q = url.searchParams;
  const event = clean(q.get('event'));
  const cid = clean(q.get('cid'));
  const clid = clean(q.get('clid'));

  if (!RELAY_KEY || q.get('key') !== RELAY_KEY) {
    log(event, cid, clid, '403-forbidden');
    return sendJson(res, 403, { ok: false, error: 'forbidden' });
  }
  if (!event || !ALLOWED_EVENTS.includes(event)) {
    log(event, cid, clid, '400-bad-event');
    return sendJson(res, 400, { ok: false, error: 'invalid or missing event' });
  }
  if (!cid && !clid) {
    log(event, cid, clid, '400-no-id');
    return sendJson(res, 400, { ok: false, error: 'cid or clid required' });
  }

  const payload = buildPayload(event, q);

  if (DRY_RUN) {
    log(event, cid, clid, 'dry-run');
    return sendJson(res, 200, { ok: true, dryRun: true, adformStatus: null, adformBody: null, payload });
  }

  if (!TRACKING_DOMAIN || !TRACKING_SETUP_ID) {
    log(event, cid, clid, '500-not-configured');
    return sendJson(res, 500, { ok: false, error: 'relay not configured' });
  }

  const endpoint = `https://${TRACKING_DOMAIN}/v2/sitetracking/${encodeURIComponent(TRACKING_SETUP_ID)}/trackingpoints/`;
  try {
    const r = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const text = await r.text();
    let body = text;
    try { body = text ? JSON.parse(text) : ''; } catch (_) { /* keep raw text */ }
    log(event, cid, clid, r.status);
    return sendJson(res, r.ok ? 200 : 502, { ok: r.ok, adformStatus: r.status, adformBody: body });
  } catch (err) {
    const reason = err && err.name === 'TimeoutError' ? 'timeout' : 'network-error';
    log(event, cid, clid, reason);
    return sendJson(res, 504, { ok: false, adformStatus: null, adformBody: null, error: `${reason}: ${err.message}` });
  }
}

const server = http.createServer((req, res) => {
  let url;
  try {
    url = new URL(req.url, 'http://localhost');
  } catch (_) {
    return sendJson(res, 400, { ok: false, error: 'bad url' });
  }

  if (req.method === 'GET' && url.pathname === '/health') {
    res.writeHead(200, { 'Content-Type': 'text/plain' });
    return res.end('ok');
  }
  if (req.method === 'GET' && url.pathname === '/postback') {
    return handlePostback(req, res, url).catch((err) => {
      console.error(`${new Date().toISOString()} internal error: ${err.message}`);
      if (!res.headersSent) sendJson(res, 500, { ok: false, error: 'internal error' });
    });
  }
  sendJson(res, 404, { ok: false, error: 'not found' });
});

server.listen(PORT, () => {
  console.log(
    `${new Date().toISOString()} relay listening on ${PORT} dryRun=${DRY_RUN} events=${ALLOWED_EVENTS.join('|')} domain=${TRACKING_DOMAIN || '(unset)'} setup=${TRACKING_SETUP_ID || '(unset)'}`
  );
});
