'use strict';

// Public test page for advertisers at /test/<token>. It checks a pasted postback URL
// without sending anything, and shows that client's real postbacks as they arrive.

const crypto = require('crypto');
const { stateOf, buildPayload, postbackPaths } = require('./relay');
const { sendFile, readJson, HEADERS } = require('./http-util');

const SAMPLES = {
  '{externalid}': '2375332706306330000',
  '{ip}': '203.0.113.10',
  '{useragent}': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0.0.0',
};

// Derived from the key, so the link itself does not contain the key.
const testerToken = (client) => crypto.createHmac('sha256', client.key).update('tester').digest('base64url').slice(0, 24);

function checkCid(v) {
  if (v === '{externalid}') return ['ok', 'cid_token'];
  if (v === null) return ['bad', 'cid_missing'];
  const state = stateOf(v);
  if (state === 'empty') return ['bad', 'cid_missing'];
  if (state === 'macro') return ['bad', 'cid_macro'];
  if (state === 'token') return ['bad', 'cid_wrong_token'];
  return /^\d+$/.test(v) ? ['warn', 'cid_fixed'] : ['bad', 'cid_not_numeric'];
}

function checkContext(v, token) {
  if (v === token) return ['ok', 'filled_by_tracker'];
  const state = stateOf(v);
  if (state === 'empty') return ['warn', 'context_missing'];
  return state === 'ok' ? ['warn', 'context_fixed'] : ['warn', 'context_wrong_token'];
}

// Returns { ok, checks: [{ id, status, code, value }], payload }. Never calls Adform.
function checkUrl(raw, client, host) {
  const checks = [];
  const add = (id, [status, code], value) => checks.push({ id, status, code, value: value == null ? '' : String(value).slice(0, 200) });
  let url;
  try { url = new URL(String(raw).trim()); } catch (_) {
    add('address', ['bad', 'not_a_url']);
    return { ok: false, checks, payload: null };
  }
  const local = url.hostname === 'localhost';
  if (url.host !== host || url.pathname !== '/postback') add('address', ['bad', 'wrong_address'], url.host + url.pathname);
  else if (url.protocol !== 'https:' && !local) add('address', ['bad', 'not_https'], url.protocol);
  else add('address', ['ok', 'address_ok'], url.host);

  const q = url.searchParams;
  add('key', q.get('key') === client.key ? ['ok', 'key_ok'] : ['bad', q.get('key') ? 'key_wrong' : 'key_missing']);
  const event = q.get('event');
  add('event', client.events.includes(event) ? ['ok', 'event_ok'] : ['bad', event ? 'event_wrong' : 'event_missing'], event);
  add('cid', checkCid(q.get('cid')), q.get('cid'));
  add('ip', checkContext(q.get('ip'), '{ip}'), q.get('ip'));
  add('ua', checkContext(q.get('ua'), '{useragent}'), q.get('ua'));

  const ok = checks.every((c) => c.status !== 'bad');
  if (!ok) return { ok, checks, payload: null };
  const filled = new URLSearchParams([...q].map(([k, v]) => [k, SAMPLES[v] || v]));
  return { ok, checks, payload: buildPayload(event, filled) };
}

function createTester({ store }) {
  return async function handle(req, res, url) {
    const send = (status, obj) => {
      res.writeHead(status, { ...HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(obj));
    };
    if (req.method === 'GET' && sendFile(res, url.pathname)) return undefined;
    const m = /^\/test\/([\w-]{24})(?:\/(info|live|check))?\/?$/.exec(url.pathname);
    if (!m) return send(404, { error: 'not_found' });
    const [, token, action] = m;
    if (!action && req.method === 'GET') return sendFile(res, '/test');

    const client = store.findClient((c) => testerToken(c) === token);
    if (!client) return send(404, { error: 'bad_test_link' });
    if (action === 'info' && req.method === 'GET') {
      return send(200, { name: client.name, mode: client.mode, events: client.events, urls: postbackPaths(client) });
    }
    if (action === 'check' && req.method === 'POST') {
      let body;
      try { body = await readJson(req); } catch (_) { return send(400, { error: 'bad json' }); }
      return send(200, checkUrl(body.url || '', client, req.headers.host));
    }
    if (action === 'live' && req.method === 'GET') {
      if (!store.isReady() || !client.id) return send(503, { error: 'db_unavailable' });
      const { logs } = await store.listLogs({ client: client.id, limit: 10 });
      return send(200, {
        logs: logs.map(({ id, at, event, result, cidState, cidRaw, ipState, uaState, adformStatus }) =>
          ({ id, at, event, result, cidState, cidRaw, ipState, uaState, adformStatus })),
      });
    }
    return send(404, { error: 'not_found' });
  };
}

module.exports = { createTester, testerToken, checkUrl };
