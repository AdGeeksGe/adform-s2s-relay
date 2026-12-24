'use strict';

// Tracker GET postback -> Adform Server-Side Tracking POST.

const TIMEOUT_MS = 10000;

// 'empty'  nothing arrived, 'token' an unreplaced tracker token or placeholder,
// 'macro'  the Adform macro was never replaced, 'ok' a usable value.
function stateOf(v) {
  const s = v == null ? '' : String(v).trim();
  if (!s) return 'empty';
  if ((s.startsWith('{') && s.endsWith('}')) || (s.startsWith('<') && s.endsWith('>'))) return 'token';
  if (s.includes('__ADFUID__')) return 'macro';
  return 'ok';
}

const clean = (v) => (stateOf(v) === 'ok' ? String(v).trim() : undefined);
// Postgres text cannot hold NUL bytes.
const clip = (v, n) => (v == null ? null : String(v).replace(/\0/g, '').slice(0, n));

// Chat apps open pasted links to draw a preview. Matched on the caller's own User-Agent header, not the ua parameter.
const PREVIEW_BOTS =
  /Slackbot|Slack-ImgProxy|WhatsApp\/|TelegramBot|facebookexternalhit|facebookcatalog|meta-externalagent|Twitterbot|LinkedInBot|Discordbot|SkypeUriPreview|Viber/i;
const isPreviewBot = (userAgent) => PREVIEW_BOTS.test(userAgent || '');

function buildPayload(event, q) {
  const [cid, clid, ip, ua, payout, txid] = ['cid', 'clid', 'ip', 'ua', 'payout', 'txid'].map((k) => clean(q.get(k)));

  const item = { name: event, identity: {} };
  if (cid) item.identity.cookieId = cid;
  if (clid) item.identity.clickId = clid;

  const userContext = {};
  if (ua) userContext.userAgent = ua;
  if (ip) userContext.userIp = ip;
  if (Object.keys(userContext).length) item.userContext = userContext;

  const variables = {};
  if (payout !== undefined && Number.isFinite(Number(payout))) variables.sales = Number(payout);
  if (txid) variables.orderid = txid;
  if (Object.keys(variables).length) item.variables = variables;

  return [item];
}

// Ready-to-paste postback URLs (without the origin), using Voluum tokens.
const postbackPaths = (c) =>
  c.events.map((event) => ({
    event,
    path: `/postback?key=${c.key}&event=${encodeURIComponent(event)}&cid={externalid}&ip={ip}&ua={useragent}&campaign={campaign.id}`,
  }));

// Returns { status, body, log }. Never puts the key in the log.
async function relayPostback(q, store, { dryRun = false, fetchImpl = fetch } = {}) {
  const event = clean(q.get('event'));
  const client = store.findByKey(q.get('key'));
  const log = {
    clientId: client ? client.id : null,
    clientName: client ? client.name : null,
    event: clip(q.get('event'), 100),
    cidState: stateOf(q.get('cid')),
    cidRaw: clip(q.get('cid'), 100),
    clidState: stateOf(q.get('clid')),
    ipState: stateOf(q.get('ip')),
    uaState: stateOf(q.get('ua')),
    campaign: clip(clean(q.get('campaign')), 100),
    adformStatus: null,
    adformBody: null,
  };
  if (log.cidState === 'ok' && !/^\d+$/.test(clean(q.get('cid')))) log.cidState = 'not_numeric';
  const done = (status, result, body) => ({ status, body, log: { ...log, result } });

  if (!client) return done(403, 'wrong_key', { ok: false, error: 'forbidden' });
  if (client.mode === 'off') return done(403, 'disabled', { ok: false, error: 'client disabled' });
  if (!event || !client.events.includes(event)) return done(400, 'bad_event', { ok: false, error: 'invalid or missing event' });
  if (!clean(q.get('cid')) && !clean(q.get('clid'))) return done(400, 'no_id', { ok: false, error: 'cid or clid required' });

  const payload = buildPayload(event, q);
  if (dryRun || client.mode === 'test') {
    return done(200, 'test', { ok: true, dryRun: true, adformStatus: null, adformBody: null, payload });
  }
  if (!client.domain || !client.setupId) return done(500, 'not_configured', { ok: false, error: 'relay not configured' });

  const endpoint = `https://${client.domain}/v2/sitetracking/${encodeURIComponent(client.setupId)}/trackingpoints/`;
  try {
    const r = await fetchImpl(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const text = await r.text();
    let body = text;
    try { body = text ? JSON.parse(text) : ''; } catch (_) { /* keep raw text */ }
    log.adformStatus = r.status;
    log.adformBody = clip(text, 1000);
    return done(r.ok ? 200 : 502, r.ok ? 'sent' : 'adform_error', { ok: r.ok, adformStatus: r.status, adformBody: body });
  } catch (err) {
    const timeout = err && err.name === 'TimeoutError';
    log.adformBody = clip(err.message, 1000);
    return done(504, timeout ? 'timeout' : 'network_error', {
      ok: false, adformStatus: null, adformBody: null, error: `${timeout ? 'timeout' : 'network-error'}: ${err.message}`,
    });
  }
}

module.exports = { relayPostback, postbackPaths, isPreviewBot, stateOf, buildPayload };
