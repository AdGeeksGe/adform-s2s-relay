'use strict';

const http = require('http');
const { createStore } = require('./store');
const { createAdmin } = require('./admin');
const { createTester } = require('./tester');
const { relayPostback, isPreviewBot } = require('./relay');

const env = process.env;
const PORT = Number(env.PORT) || 3000;
const DRY_RUN = String(env.DRY_RUN || '').toLowerCase() === 'true';

// The original single client. Seeds an empty database and is the fallback until the database loads.
const envClient = env.RELAY_KEY
  ? {
      name: env.CLIENT_NAME || 'Kixo9',
      key: env.RELAY_KEY,
      domain: (env.TRACKING_DOMAIN || '').trim(),
      setupId: (env.TRACKING_SETUP_ID || '').trim(),
      events: (env.ALLOWED_EVENTS || '').split(',').map((s) => s.trim()).filter(Boolean),
      mode: 'live',
    }
  : null;

const store = createStore({ databaseUrl: env.DATABASE_URL, envClient });
const admin = createAdmin({ password: env.ADMIN_PASSWORD, store });
const tester = createTester({ store });
const now = () => new Date().toISOString();

function sendJson(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

// Requests with a wrong key come from anyone, so cap how many reach the database.
let unknownWindow = 0;
let unknownCount = 0;
function mayStore(log) {
  if (log.result !== 'wrong_key') return true;
  const minute = Math.floor(Date.now() / 60000);
  if (minute !== unknownWindow) { unknownWindow = minute; unknownCount = 0; }
  return ++unknownCount <= 30;
}

async function handlePostback(req, res, url) {
  if (isPreviewBot(req.headers['user-agent'])) {
    console.log(`${now()} ignored link preview bot`);
    return sendJson(res, 200, { ok: false, ignored: 'link preview bot' });
  }
  const { status, body, log } = await relayPostback(url.searchParams, store, { dryRun: DRY_RUN });
  sendJson(res, status, body);
  const safe = (v) => JSON.stringify(v || '-');
  console.log(
    `${now()} client=${safe(log.clientName)} event=${safe(log.event)} cid=${log.cidState} clid=${log.clidState} result=${log.result} adform=${log.adformStatus || '-'}`
  );
  if (mayStore(log)) await store.addLog(log).catch((e) => console.error(`${now()} log not saved: ${e.message}`));
}

const server = http.createServer((req, res) => {
  let url;
  try {
    url = new URL(req.url, 'http://localhost');
  } catch (_) {
    return sendJson(res, 400, { ok: false, error: 'bad url' });
  }
  const guard = (p) => p.catch((err) => {
    console.error(`${now()} internal error: ${err.message}`);
    if (!res.headersSent) sendJson(res, 500, { ok: false, error: 'internal error' });
  });

  if (req.method === 'GET' && url.pathname === '/health') {
    res.writeHead(200, { 'Content-Type': 'text/plain' });
    return res.end('ok');
  }
  if (req.method === 'GET' && url.pathname === '/postback') return guard(handlePostback(req, res, url));
  if (url.pathname === '/admin' || url.pathname.startsWith('/admin/')) return guard(admin(req, res, url));
  if (url.pathname.startsWith('/test/')) return guard(tester(req, res, url));
  sendJson(res, 404, { ok: false, error: 'not found' });
});

async function initWithRetry() {
  try {
    await store.init();
    if (env.DATABASE_URL) console.log(`${now()} database ready`);
  } catch (e) {
    console.error(`${now()} database not ready, retrying: ${e.message}`);
    setTimeout(initWithRetry, 5000).unref();
  }
}

// Load clients before accepting traffic, but never block startup on the database for long.
Promise.race([initWithRetry(), new Promise((r) => setTimeout(r, 8000))]).then(() => {
  server.listen(PORT, () => console.log(`${now()} relay listening on ${PORT} dryRun=${DRY_RUN} db=${store.isReady()}`));
});
setInterval(() => { if (store.isReady()) store.prune().catch(() => {}); }, 24 * 3600 * 1000).unref();

process.on('SIGTERM', () => {
  server.close(async () => { await store.close(); process.exit(0); });
  server.closeIdleConnections();
});
